package bridge

import (
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func testConfig(upstream *httptest.Server) Config {
	return Config{Client: upstream.Client(), Upstream: upstream.URL, Authority: "127.0.0.1:17835", Version: "test", Assets: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { io.WriteString(w, "embedded Vue") })}
}
func TestWireContract(t *testing.T) {
	for _, size := range []int{0, 1, 65536, 65537} {
		t.Run(fmt.Sprint(size), func(t *testing.T) {
			body := ""
			if size > 0 {
				body = "0" + strings.Repeat(" ", size-1)
			}
			called := false
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				called = true
				data, _ := io.ReadAll(r.Body)
				if r.Host != "127.0.0.1:17834" || r.URL.Path != "/action" || r.URL.RawQuery != "" || r.Header.Get("Origin") != "" || r.ContentLength != int64(size) || len(r.TransferEncoding) != 0 || string(data) != body {
					t.Errorf("changed wire contract: %s %s length=%d", r.Host, r.URL, r.ContentLength)
				}
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(422)
				io.WriteString(w, `{"error":"helper validation"}`)
			}))
			defer upstream.Close()
			r := httptest.NewRequest("POST", "http://127.0.0.1:17835/api/action?ignored=1", strings.NewReader(body))
			r.Header.Set("Content-Type", "application/json")
			r.Header.Set("Origin", "http://127.0.0.1:17835")
			w := httptest.NewRecorder()
			New(testConfig(upstream)).ServeHTTP(w, r)
			want := 422
			if size == 0 {
				want = 400
			}
			if size > 65536 {
				want = 413
			}
			if w.Code != want || called != (want == 422) {
				t.Fatalf("HTTP %d called=%v want=%d", w.Code, called, want)
			}
			if want == 422 && w.Body.String() != `{"error":"helper validation"}` {
				t.Fatal("helper error body changed")
			}
		})
	}
}
func TestBoundaryAndAssets(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { t.Error("unexpected upstream call") }))
	defer upstream.Close()
	h := New(testConfig(upstream))
	for _, tc := range []struct {
		method, path, host, origin, kind, body string
		code                                   int
	}{
		{"POST", "/api/action", "127.0.0.1:17835", "https://evil.test", "application/json", "{}", 403},
		{"POST", "/api/action", "evil.test", "", "application/json", "{}", 403},
		{"POST", "/api/action", "127.0.0.1:17835", "null", "application/json", "{}", 403},
		{"POST", "/api/action", "127.0.0.1:17835", "", "text/plain", "{}", 415},
		{"POST", "/api/action", "127.0.0.1:17835", "", "application/json", "{bad", 400},
		{"GET", "/api/action", "127.0.0.1:17835", "", "", "", 405},
		{"POST", "/api/status", "127.0.0.1:17835", "", "", "", 405},
		{"GET", "/api/unknown", "127.0.0.1:17835", "", "", "", 404},
		{"GET", "/api/profiles", "127.0.0.1:17835", "", "", "", 200},
		{"GET", "/api/info", "127.0.0.1:17835", "", "", "", 200},
		{"GET", "/assets/app.js", "127.0.0.1:17835", "", "", "", 200},
	} {
		r := httptest.NewRequest(tc.method, "http://127.0.0.1:17835"+tc.path, strings.NewReader(tc.body))
		r.Host = tc.host
		if tc.origin != "" {
			r.Header.Set("Origin", tc.origin)
		}
		r.Header.Set("Content-Type", tc.kind)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != tc.code {
			t.Errorf("%s %s: HTTP %d want%d", tc.method, tc.path, w.Code, tc.code)
		}
	}
}
