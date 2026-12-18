package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func nativePacket(deck int, generation string) wavePacket {
	const kind = "native-overview"
	n, duration, coverage := 1024, 1440950.0, 1440000.0
	if deck == 2 {
		n, duration, coverage = 128, 1999, 1000
	}
	bands := make([]byte, 0, n*3)
	for i := range n {
		bands = append(bands, byte(230-i%9-deck*3), byte(150-i%8+deck*4), byte(72-i%5+deck*8))
	}
	return wavePacket{Version: 1, SourceID: localDeckSource(deck), Deck: deck, Generation: generation,
		DurationMS: duration, Kind: kind, CoverageMS: &coverage, Encoding: "uint8",
		BinsPerSecond: float64(n) * 1000 / coverage, Bands: base64.RawStdEncoding.EncodeToString(bands)}
}

func nativeTrack(packet wavePacket, wave bool) map[string]any {
	return map[string]any{"deck": packet.Deck, "sourceId": packet.SourceID, "generation": packet.Generation,
		"title": "True fixture track", "artist": "Fixture artist", "key": "5B", "durationMs": packet.DurationMS,
		"artwork": packet.Deck == 1, "waveform": wave, "ageMs": 0}
}

func nativeClock(deck int, position float64) map[string]any {
	return map[string]any{"deck": deck, "source": "local", "sourceId": localDeckSource(deck),
		"playing": true, "currentBpm": 132.5, "beat": 2.1, "positionMs": position}
}

func TestOperatorNativeOverviewWire(t *testing.T) {
	long := nativePacket(1, "take-old")
	short := nativePacket(2, "take-short")
	if long.BinsPerSecond >= 1 || !long.valid(long.DurationMS) || !short.valid(short.DurationMS) {
		t.Fatal("did not accept genuine distinct measured extent and sub-Hz native density")
	}
	for name, mutate := range map[string]func(*wavePacket){
		"other-local-slot":  func(p *wavePacket) { p.SourceID = "local:2" },
		"wrong-geometry":    func(p *wavePacket) { p.BinsPerSecond /= 2 },
		"cover-is-required": func(p *wavePacket) { p.CoverageMS = nil },
		"not-legacy":        func(p *wavePacket) { p.Kind = "" },
		"unknown-kind":      func(p *wavePacket) { p.Kind = "native-detailed" },
		"unexpected-peaks":  func(p *wavePacket) { p.Peaks = []int{0} },
		"unexpected-rms":    func(p *wavePacket) { p.RMS = []int{0} },
		"fake-coverage":     func(p *wavePacket) { *p.CoverageMS -= 10000 },
		"invalid-base64":    func(p *wavePacket) { p.Bands = "\n" + p.Bands[1:] },
	} {
		t.Run(name, func(t *testing.T) {
			p := nativePacket(1, "take-old")
			mutate(&p)
			if p.valid(long.DurationMS) {
				t.Fatal("invalid native packet became selectable")
			}
		})
	}
	if long.valid(0) || long.valid(long.DurationMS+250.001) {
		t.Fatal("missing or different active-track duration authorized an analysis")
	}
	raw, err := json.Marshal(long)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := readWavePacket(raw); err != nil {
		t.Fatal("valid exact wire rejected:", err)
	}
	for _, extra := range []string{`{"deck":2,`, `{"SourceID":"local:2",`, `{"audio":"fixture.mp3",`} {
		if _, err := readWavePacket([]byte(extra + string(raw[1:]))); err == nil {
			t.Fatal("unexpected duplicate/case-alias/audio field accepted")
		}
	}
	legacyNull := []byte(`{"version":1,"deck":1,"sourceId":"local:1","generation":"old","durationMs":1000,"binsPerSecond":2,"encoding":"uint8","peaks":[0,1],"kind":null,"coverageMs":null}`)
	if _, err := readWavePacket(legacyNull); err == nil {
		t.Fatal("null native pair must not masquerade as legacy")
	}
}

type getResult struct {
	status int
	err    error
}

// Use the same cookie and exact Host/Tailscale test seam as the normal
// helpers, but never call t.Fatal on the goroutine that holds an old request.
func asyncRead(o *operatorTest, path string) <-chan getResult {
	ch := make(chan getResult, 1)
	go func() {
		r, err := http.NewRequest(http.MethodGet, o.base.URL+path, nil)
		if err != nil {
			ch <- getResult{err: err}
			return
		}
		r.Host = strings.TrimPrefix(fakeOrigin, "https://")
		r.Header.Set("Tailscale-User-Login", fakeUser)
		r.Header.Set("Sec-Fetch-Site", "same-origin")
		r.AddCookie(o.cookie)
		result, err := o.base.Client().Do(r)
		if err != nil {
			ch <- getResult{err: err}
			return
		}
		defer result.Body.Close()
		_, err = io.Copy(io.Discard, result.Body)
		ch <- getResult{status: result.StatusCode, err: err}
	}()
	return ch
}

func waitResult(t *testing.T, ch <-chan getResult, want int) {
	t.Helper()
	select {
	case got := <-ch:
		if got.err != nil || got.status != want {
			t.Fatalf("late request got %d, error %v; want %d", got.status, got.err, want)
		}
	case <-time.After(4 * time.Second):
		t.Fatal("late request did not resolve")
	}
}

func TestNativeMediaGrantLateReplayAndFreshness(t *testing.T) {
	clock := &atomic.Int64{}
	clock.Store(time.Now().UnixMilli())
	var phase atomic.Int32
	started, release := make(chan struct{}), make(chan struct{})
	oldStatus, newStatus := make(chan struct{}), make(chan struct{})
	var unblock, unblockStatus sync.Once
	defer unblock.Do(func() { close(release) })
	defer unblockStatus.Do(func() { close(newStatus) })
	var denied, nWave atomic.Int32
	const route = "/api/operator/media/1/take-old/waveform"
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet || r.URL.RawQuery != "" || r.Header.Get("Range") != "" ||
			r.Header.Get("Cookie") != "" || r.Header.Get("Tailscale-User-Login") != "" {
			denied.Add(1)
			problem(w, 400, "not-an-analysis-read")
			return
		}
		current := phase.Load()
		switch r.URL.Path {
		case "/api/status":
			a := nativePacket(1, "take-old")
			aClock := nativeClock(1, 0)
			wave := true
			switch current {
			case 1:
				a.Generation = "take-new" // Same title, different active track.
			case 3:
				wave = false
			case 4:
				aClock["source"], aClock["sourceId"] = "peer", "remote-private-name"
				a.SourceID = "remote-private-name"
			case 5:
				aClock["observedAgeMs"] = 1400.0
			case 6:
				select {
				case <-oldStatus:
				default:
					close(oldStatus)
				}
				<-newStatus // A stale status response completes after the new track.
			}
			replyJSON(w, 200, map[string]any{"running": false, "decksAgeMs": 0,
				"config":      map[string]any{"patch": []fixtureID{testFixture}},
				"decks":       []any{aClock, nativeClock(2, 1500)},
				"deckMediaV1": map[string]any{"decks": []any{nativeTrack(a, wave), nativeTrack(nativePacket(2, "take-b"), true)}}})
		case "/api/engine-media/1/take-old/waveform":
			if nWave.Add(1) == 1 {
				close(started)
				<-release
			}
			p := nativePacket(1, "take-old")
			if current == 7 {
				p.SourceID = "local:2"
			}
			replyJSON(w, 200, p)
		case "/api/engine-media/2/take-b/waveform":
			replyJSON(w, 200, nativePacket(2, "take-b"))
		default:
			denied.Add(1)
			problem(w, 404, "not-an-analysis-route")
		}
	}))
	t.Cleanup(up.Close)
	code := bytes.Repeat([]byte{0x51}, 32)
	hash := sha256.Sum256(code)
	g, err := newGateway(fileConfig{Listen: "127.0.0.1:17837", Studio: strings.TrimPrefix(up.URL, "http://"),
		Origin: fakeOrigin, Operator: fakeUser, CodeSHA256: hex.EncodeToString(hash[:]), Fixture: testFixture},
		false, func() time.Time { return time.UnixMilli(clock.Load()) })
	if err != nil {
		t.Fatal(err)
	}
	defer g.bridge.close()
	base := httptest.NewTLSServer(g)
	t.Cleanup(base.Close)
	o := &operatorTest{t: t, base: base, clock: clock, code: hex.EncodeToString(code)}
	o.login()
	status := func() string { return o.expect(http.MethodGet, "/api/operator/status", "", 200, nil) }
	s := status()
	if !strings.Contains(s, "\"positionMs\":0") || strings.Contains(s, "sourceId") {
		t.Fatalf("zero-cursor or private projection is incorrect: %s", s)
	}
	old := asyncRead(o, route)
	select {
	case <-started:
	case <-time.After(3 * time.Second):
		t.Fatal("old same-slot Wave GET did not start")
	}
	phase.Store(1)
	status()
	o.expect(http.MethodGet, route, "", 404, nil)
	phase.Store(2) // Even reusing the same generation must not revive an old in-flight grant.
	status()
	unblock.Do(func() { close(release) })
	waitResult(t, old, 404)
	body := o.expect(http.MethodGet, route, "", 200, nil)
	var packet wavePacket
	if json.Unmarshal([]byte(body), &packet) != nil || packet.Kind != "native-overview" || packet.CoverageMS == nil ||
		*packet.CoverageMS != 1440000 || packet.Bands != nativePacket(1, "take-old").Bands {
		t.Fatal("native waveform data was rewritten or lost")
	}
	phase.Store(7)
	o.expect(http.MethodGet, route, "", 404, nil)
	phase.Store(6)
	delayed := asyncRead(o, "/api/operator/status")
	select {
	case <-oldStatus:
	case <-time.After(3 * time.Second):
		t.Fatal("out-of-order status request did not start")
	}
	phase.Store(1)
	status()
	unblockStatus.Do(func() { close(newStatus) })
	waitResult(t, delayed, 409)
	o.expect(http.MethodGet, route, "", 404, nil)
	for _, state := range []int32{3, 4, 5} {
		phase.Store(state)
		raw := status()
		if strings.Contains(raw, "remote-private-name") {
			t.Fatal("upstream device identity leaked into operator status")
		}
		if state == 5 {
			clock.Add(101) // Track metadata still fresh, its deck observation is not.
		}
		o.expect(http.MethodGet, route, "", 404, nil)
		o.expect(http.MethodGet, "/api/operator/media/2/take-b/waveform", "", 200, nil)
	}
	for _, asset := range []string{"audio", "file", "pcm", "waveform?url=https://fixture.invalid/track.mp3"} {
		o.expect(http.MethodGet, fmt.Sprintf("/api/operator/media/2/take-b/%s", asset), "", 404, nil)
	}
	if denied.Load() != 0 {
		t.Fatalf("non-media or non-status request reached the mock bridge: %d", denied.Load())
	}
}
