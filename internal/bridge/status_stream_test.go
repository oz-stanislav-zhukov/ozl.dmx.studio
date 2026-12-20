package bridge

import (
	"bufio"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestStatusStreamJoinsChanges(t *testing.T) {
	answers := make(chan byte, 4)
	helper := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/stream" || r.Host != "127.0.0.1:17834" {
			http.NotFound(w, r)
			return
		}
		conn, rw, err := http.NewResponseController(w).Hijack()
		if err != nil {
			return
		}
		defer conn.Close()
		_, _ = io.WriteString(conn, "HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: ozl-status\r\n\r\n")
		for _, line := range []string{`{"running":false,"config":{"a":1}}`, `{"running":true}`} {
			_, _ = io.WriteString(conn, line+"\n")
			b, _ := rw.ReadByte()
			answers <- b
		}
		_, _ = rw.ReadByte()
	}))
	defer helper.Close()
	const authority = "127.0.0.1:17835"
	// The window's server limits must not cut the held reply.
	panel := httptest.NewUnstartedServer(New(Config{Client: &http.Client{Timeout: 300 * time.Millisecond}, Upstream: helper.URL, Authority: authority, Assets: http.NotFoundHandler()}))
	panel.Config.ReadTimeout = 200 * time.Millisecond
	panel.Start()
	defer panel.Close()
	req, _ := http.NewRequest("GET", panel.URL+"/api/status/stream", nil)
	req.Host = authority
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.Header.Get("Content-Type") != "text/event-stream" {
		t.Fatal(resp.Status)
	}
	r := bufio.NewReader(resp.Body)
	for _, want := range []string{`"running":false`, `"running":true`} {
		line, err := r.ReadString('\n')
		if err != nil || !strings.HasPrefix(line, "data: {") || !strings.Contains(line, want) || !strings.Contains(line, `"config":{"a":1}`) {
			t.Fatal(line, err)
		}
		if b := <-answers; b != '.' {
			t.Fatal("line not answered")
		}
		_, _ = r.ReadString('\n')
	}
	ended := make(chan struct{})
	go func() { _, _ = r.ReadByte(); close(ended) }()
	select {
	case <-ended:
		t.Fatal("the held reply was cut")
	case <-time.After(700 * time.Millisecond):
	}
}

func TestStatusStreamWithOlderHelper(t *testing.T) {
	helper := httptest.NewServer(http.NotFoundHandler())
	defer helper.Close()
	h := New(Config{Client: http.DefaultClient, Upstream: helper.URL, Authority: "127.0.0.1:17835", Assets: http.NotFoundHandler()})
	req := httptest.NewRequest("GET", "/api/status/stream", nil)
	req.Host = "127.0.0.1:17835"
	w := httptest.NewRecorder()
	h.ServeHTTP(w, req)
	if w.Code != http.StatusNotImplemented {
		t.Fatal(w.Code)
	}
}
