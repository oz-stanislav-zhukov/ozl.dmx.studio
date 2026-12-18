// A PC-only prototype: its two decks are in memory. There is no hardware adapter.
package main

import (
	"embed"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"mime"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"
)

//go:embed demo.html demo.js demo.css
var web embed.FS

const maxViewAge = 1500 * time.Millisecond

type command struct {
	Deck       int    `json:"deck"`
	Action     string `json:"action"`
	Revision   uint64 `json:"revision"`
	View       uint64 `json:"view"`
	ConfirmCue bool   `json:"confirmCue"`
}
type mockDeck struct {
	loaded, playing bool
	revision        uint64
	ms, cue         int64
	started         time.Time
}
type deckState struct {
	Deck       int    `json:"deck"`
	Loaded     bool   `json:"loaded"`
	Playing    bool   `json:"playing"`
	Revision   uint64 `json:"revision"`
	PositionMS int64  `json:"positionMs"`
}

func (d mockDeck) position(now time.Time) int64 {
	if d.playing && now.After(d.started) {
		return d.ms + now.Sub(d.started).Milliseconds()
	}
	return d.ms
}

type demo struct {
	authority string
	enabled   bool
	now       func() time.Time
	mu        sync.Mutex
	decks     [2]mockDeck
	view      uint64
	viewAt    time.Time
	sent      [2]uint64
}

func newDemo(authority string, enabled bool) *demo {
	return &demo{authority: authority, enabled: enabled, now: time.Now, decks: [2]mockDeck{
		{loaded: true, revision: 1, ms: 35000, cue: 8000},
		{loaded: true, revision: 1, ms: 42000, cue: 16000},
	}}
}

func (d *demo) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'")
	w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")

	remote, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil || !net.ParseIP(remote).IsLoopback() || r.Host != d.authority {
		http.Error(w, "loopback authority required", http.StatusForbidden)
		return
	}
	origin := r.Header.Values("Origin")
	if len(origin) > 1 || len(origin) == 1 && origin[0] != "http://"+d.authority || r.Method == "POST" && len(origin) != 1 {
		http.Error(w, "same origin required", http.StatusForbidden)
		return
	}
	site := r.Header.Values("Sec-Fetch-Site")
	if len(site) > 1 || len(site) == 1 && site[0] != "same-origin" &&
		!(r.Method == "GET" && r.URL.Path == "/" && site[0] == "none") {
		http.Error(w, "same site rejected", http.StatusForbidden)
		return
	}
	if r.URL.RawPath != "" || r.URL.RawQuery != "" || r.URL.ForceQuery || r.URL.Fragment != "" {
		http.NotFound(w, r)
		return
	}

	switch r.URL.Path {
	case "/api/command":
		if r.Method != http.MethodPost {
			w.Header().Set("Allow", http.MethodPost)
			http.Error(w, "POST required", http.StatusMethodNotAllowed)
			return
		}
		d.execute(w, r)
	case "/", "/demo.js", "/demo.css", "/api/state":
		if r.Method != http.MethodGet {
			w.Header().Set("Allow", http.MethodGet)
			http.Error(w, "GET required", http.StatusMethodNotAllowed)
			return
		}
		if r.URL.Path == "/api/state" {
			d.snapshot(w)
			return
		}
		file := strings.TrimPrefix(r.URL.Path, "/")
		if file == "" {
			file = "demo.html"
		}
		data, err := web.ReadFile(file)
		if err != nil {
			http.NotFound(w, r)
			return
		}
		typ := map[string]string{"demo.html": "text/html", "demo.js": "text/javascript", "demo.css": "text/css"}[file]
		w.Header().Set("Content-Type", typ+"; charset=utf-8")
		_, _ = w.Write(data)
	default:
		http.NotFound(w, r)
	}
}

func (d *demo) snapshot(w http.ResponseWriter) {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.view++
	d.viewAt = d.now()
	state := struct {
		Mode    string       `json:"mode"`
		Enabled bool         `json:"enabled"`
		View    uint64       `json:"view"`
		Decks   [2]deckState `json:"decks"`
	}{Mode: "mock", Enabled: d.enabled, View: d.view}
	for i, deck := range d.decks {
		d.sent[i] = deck.revision
		state.Decks[i] = deckState{i + 1, deck.loaded, deck.playing, deck.revision, deck.position(d.viewAt)}
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(state)
}

func (d *demo) execute(w http.ResponseWriter, r *http.Request) {
	if !d.enabled {
		http.Error(w, "demo controls not enabled", http.StatusForbidden)
		return
	}
	intent := r.Header.Values("X-OZL-Deck-Intent")
	if len(intent) != 1 || intent[0] != "operator-click" {
		http.Error(w, "explicit client intent header required", http.StatusForbidden)
		return
	}
	ct, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || ct != "application/json" {
		http.Error(w, "JSON required", http.StatusUnsupportedMediaType)
		return
	}
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 512))
	decoder.DisallowUnknownFields()
	var c command
	if err := decoder.Decode(&c); err != nil || decoder.Decode(new(any)) != io.EOF ||
		c.Deck < 1 || c.Deck > 2 || c.Revision == 0 || c.View == 0 ||
		(c.Action != "play" && c.Action != "pause" && c.Action != "cue") ||
		c.ConfirmCue != (c.Action == "cue") {
		http.Error(w, "invalid command or missing Cue confirmation", http.StatusBadRequest)
		return
	}

	d.mu.Lock()
	defer d.mu.Unlock()
	now := d.now()
	deck := &d.decks[c.Deck-1]
	age := now.Sub(d.viewAt)
	if c.View != d.view || age < 0 || age >= maxViewAge || c.Revision != d.sent[c.Deck-1] ||
		c.Revision != deck.revision || !deck.loaded ||
		(c.Action == "play" && deck.playing) || (c.Action == "pause" && !deck.playing) ||
		(c.Action == "cue" && deck.playing) {
		http.Error(w, "stale, unloaded or incompatible deck state", http.StatusConflict)
		return
	}

	d.view++ // consume the view before success; a repeated click cannot reuse it.
	switch c.Action {
	case "play":
		deck.playing, deck.started = true, now
	case "pause":
		deck.ms, deck.playing = deck.position(now), false
	case "cue":
		deck.ms = deck.cue
	}
	deck.revision++
	w.WriteHeader(http.StatusNoContent)
}

func main() {
	enable := flag.Bool("demo", false, "enable Play/Pause/Cue only on the two offline mock decks")
	flag.Parse()
	l, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		log.Fatal(err)
	}
	defer l.Close()
	authority := l.Addr().String()
	fmt.Printf("Offline Deck Control mock: http://%s (controls enabled: %t)\n", authority, *enable)
	server := &http.Server{Handler: newDemo(authority, *enable), ReadHeaderTimeout: 2 * time.Second,
		ReadTimeout: 3 * time.Second, WriteTimeout: 3 * time.Second, IdleTimeout: 15 * time.Second}
	if err = server.Serve(l); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
}
