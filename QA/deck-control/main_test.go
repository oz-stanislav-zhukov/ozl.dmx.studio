package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

type fixture struct {
	t       *testing.T
	server  *httptest.Server
	demo    *demo
	elapsed atomic.Int64
}

func newFixture(t *testing.T, enabled bool) *fixture {
	t.Helper()
	s := httptest.NewUnstartedServer(nil)
	d := newDemo(s.Listener.Addr().String(), enabled)
	f := &fixture{t: t, server: s, demo: d}
	base := time.Now()
	d.now = func() time.Time { return base.Add(time.Duration(f.elapsed.Load())) }
	s.Config.Handler = d
	s.Start()
	t.Cleanup(s.Close)
	return f
}

type status struct {
	Mode    string
	View    uint64
	Enabled bool
	Decks   [2]deckState
}

func (f *fixture) query(method, path, body string, edit func(*http.Request)) (int, []byte) {
	f.t.Helper()
	r, err := http.NewRequest(method, f.server.URL+path, strings.NewReader(body))
	if err != nil {
		f.t.Fatal(err)
	}
	if method == "POST" {
		r.Header.Set("Origin", f.server.URL)
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("X-OZL-Deck-Intent", "operator-click")
	}
	if edit != nil {
		edit(r)
	}
	resp, err := f.server.Client().Do(r)
	if err != nil {
		f.t.Fatal(err)
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(resp.Body)
	if err != nil {
		f.t.Fatal(err)
	}
	return resp.StatusCode, data
}

func (f *fixture) snapshot() status {
	f.t.Helper()
	code, body := f.query("GET", "/api/state", "", nil)
	var out status
	if code != 200 || json.Unmarshal(body, &out) != nil || out.Mode != "mock" {
		f.t.Fatalf("bad mock state: %d %s", code, body)
	}
	return out
}

func cmd(s status, deck int, action string, confirm bool) string {
	b, _ := json.Marshal(command{deck, action, s.Decks[deck-1].Revision, s.View, confirm})
	return string(b)
}

func (f *fixture) post(body string, want int) {
	f.t.Helper()
	if code, reply := f.query("POST", "/api/command", body, nil); code != want {
		f.t.Fatalf("POST %s: got %d want %d: %s", body, code, want, reply)
	}
}

func TestDemoDisabledByDefault(t *testing.T) {
	f := newFixture(t, false)
	initial := f.snapshot()
	if initial.Enabled {
		t.Fatal("mock accepted enabling without local process opt-in")
	}
	f.post(cmd(initial, 1, "play", false), http.StatusForbidden)
	after := f.snapshot()
	if after.Decks != initial.Decks {
		t.Fatal("disabled demo changed deck state")
	}
	code, page := f.query("GET", "/", "", nil)
	if code != 200 || !bytes.Contains(page, []byte("ТОЛЬКО СИМУЛЯЦИЯ")) || bytes.Count(page, []byte(" disabled>")) != 6 {
		t.Fatal("HTML must identify itself as a mock and initially disable all deck controls")
	}
}

func TestPlayPauseCueAreLocalAndPerDeck(t *testing.T) {
	f := newFixture(t, true)
	start := f.snapshot()
	play := cmd(start, 1, "play", false)
	f.post(play, http.StatusNoContent)
	f.post(play, http.StatusConflict) // no replay or second toggle
	f.elapsed.Add(int64(2 * time.Second))
	playing := f.snapshot()
	if !playing.Decks[0].Playing || playing.Decks[0].PositionMS != 37000 || playing.Decks[1] != start.Decks[1] {
		t.Fatalf("after Play on Deck 1: %+v", playing)
	}
	f.post(cmd(playing, 1, "cue", true), http.StatusConflict)
	f.post(cmd(playing, 1, "pause", false), http.StatusNoContent)
	paused := f.snapshot()
	f.post(cmd(paused, 1, "cue", false), http.StatusBadRequest)
	f.post(cmd(paused, 1, "cue", true), http.StatusNoContent)
	cued := f.snapshot()
	if cued.Decks[0].Playing || cued.Decks[0].PositionMS != 8000 || cued.Decks[1] != start.Decks[1] {
		t.Fatalf("after Cue on Deck 1: %+v", cued)
	}
	f.post(cmd(cued, 2, "play", false), http.StatusNoContent)
	next := f.snapshot()
	if !next.Decks[1].Playing || next.Decks[0] != cued.Decks[0] {
		t.Fatalf("after Play on Deck 2: %+v", next)
	}
	f.post(cmd(next, 2, "pause", false), http.StatusNoContent)
	f.post(cmd(f.snapshot(), 2, "cue", true), http.StatusNoContent)
	if got := f.snapshot().Decks[1]; got.Playing || got.PositionMS != 16000 {
		t.Fatalf("after Cue on Deck 2: %+v", got)
	}
}

func TestFreshViewAndLoadedStateRequired(t *testing.T) {
	f := newFixture(t, true)
	stale := f.snapshot()
	f.elapsed.Add(int64(maxViewAge))
	f.post(cmd(stale, 1, "play", false), http.StatusConflict)
	view := f.snapshot()
	oldView := view
	view = f.snapshot()
	f.post(cmd(oldView, 1, "play", false), http.StatusConflict)
	f.demo.mu.Lock()
	f.demo.decks[0].loaded = false
	f.demo.mu.Unlock()
	f.post(cmd(view, 1, "play", false), http.StatusConflict)
	fresh := f.snapshot()
	f.post(cmd(fresh, 1, "play", false), http.StatusConflict)
	if fresh.Decks[0].Playing || fresh.Decks[0].Revision != stale.Decks[0].Revision {
		t.Fatal("stale or empty deck unexpectedly executed a command")
	}
}

func TestStrictSameOriginAndAllowlist(t *testing.T) {
	f := newFixture(t, true)
	before := f.snapshot()
	good := cmd(before, 1, "play", false)
	fixtures := []struct {
		name   string
		path   string
		body   string
		edit   func(*http.Request)
		status int
	}{
		{"foreign host", "/api/command", good, func(r *http.Request) { r.Host = "untrusted.invalid" }, 403},
		{"absent origin", "/api/command", good, func(r *http.Request) { r.Header.Del("Origin") }, 403},
		{"foreign origin", "/api/command", good, func(r *http.Request) { r.Header.Set("Origin", "https://untrusted.invalid") }, 403},
		{"duplicate origin", "/api/command", good, func(r *http.Request) { r.Header.Add("Origin", f.server.URL) }, 403},
		{"same site not same origin", "/api/command", good, func(r *http.Request) { r.Header.Set("Sec-Fetch-Site", "same-site") }, 403},
		{"intent header", "/api/command", good, func(r *http.Request) { r.Header.Del("X-OZL-Deck-Intent") }, 403},
		{"query", "/api/command?url=x", good, nil, 404},
		{"encoded path", "/%61pi/command", good, nil, 404},
		{"untrusted fields", "/api/command", strings.Replace(good, "{", `{"path":"/",`, 1), nil, 400},
		{"another object", "/api/command", good + "{}", nil, 400},
		{"wrong media type", "/api/command", good, func(r *http.Request) { r.Header.Set("Content-Type", "text/plain") }, 415},
		{"bad deck", "/api/command", strings.Replace(good, `"deck":1`, `"deck":3`, 1), nil, 400},
		{"arbitrary action", "/api/command", strings.Replace(good, `"play"`, `"toggle_play"`, 1), nil, 400},
		{"oversize", "/api/command", strings.Repeat(" ", 1024) + good, nil, 400},
	}
	for _, tc := range fixtures {
		t.Run(tc.name, func(t *testing.T) {
			if got, body := f.query("POST", tc.path, tc.body, tc.edit); got != tc.status {
				t.Fatalf("response %d, wanted %d: %s", got, tc.status, body)
			}
		})
	}
	if code, _ := f.query("GET", "/api/command", "", nil); code != 405 {
		t.Fatal("GET may not execute a command")
	}
	after := f.snapshot()
	if after.Decks != before.Decks {
		t.Fatal(fmt.Sprintf("unauthorized request changed decks: %+v", after))
	}
}
