package nativewaveqa

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"ozl.dmx.studio/internal/bridge"
)

const (
	genA   = "0123456789abcdef0123456789abcd11"
	genA2  = "0123456789abcdef0123456789abcd22"
	genB   = "0123456789abcdef0123456789abcd33"
	prefix = "/api/engine-media/"
)

type wave struct {
	Version       int     `json:"version"`
	Deck          int     `json:"deck"`
	SourceID      string  `json:"sourceId"`
	Generation    string  `json:"generation"`
	DurationMS    float64 `json:"durationMs"`
	BinsPerSecond float64 `json:"binsPerSecond"`
	Encoding      string  `json:"encoding"`
	Bands         []byte  `json:"bands"`
	Kind          string  `json:"kind,omitempty"`
	CoverageMS    float64 `json:"coverageMs,omitempty"`
}

// Synthetic analysis bytes, deliberately not PCM or a music-file fixture.
// Each quarter lights an independent lane; the last bin is also distinctive.
func analysis(x int, length float64, count int) wave {
	b := make([]byte, count*3)
	for i := 0; i < count; i++ {
		switch i * 4 / count {
		case 0:
			b[i*3] = 232
		case 1:
			b[i*3+1] = 191
		case 2:
			b[i*3+2] = 159
		case 3:
			copy(b[i*3:], []byte{68, 111, 237})
		}
	}
	copy(b[len(b)-3:], []byte{245, 101, 57})
	g := genA
	if x == 2 {
		g = genB
		for i := 0; i < len(b); i += 3 {
			b[i], b[i+2] = b[i+2], b[i]
		}
	}
	return wave{Version: 1, Deck: x, SourceID: fmt.Sprintf("local:%d", x), Generation: g, DurationMS: length,
		BinsPerSecond: float64(count) * 1000 / length, Encoding: "uint8", Bands: b}
}

type fixture struct {
	h        http.Handler
	revision atomic.Uint64
	genres   atomic.Value // [2]wave
	delay    func(wave)
	edit     func(*wave, http.Header)
	calls    []string
	mu       sync.Mutex
}

func (f *fixture) audit(t *testing.T, r *http.Request, host string) {
	t.Helper()
	if r.Method != "GET" || r.Host != host || r.URL.RawQuery != "" || r.ContentLength > 0 ||
		r.Header.Get("Authorization") != "" || r.Header.Get("Cookie") != "" ||
		r.Header.Get("Range") != "" || r.Header.Get("Origin") != "" {
		t.Errorf("unexpected outgoing request class: %s %s", r.Method, r.URL.Path)
	}
	f.mu.Lock()
	f.calls = append(f.calls, r.URL.Path)
	f.mu.Unlock()
}

func newFixture(t *testing.T, a, b wave, delay func(wave), edit func(*wave, http.Header)) *fixture {
	t.Helper()
	f := &fixture{delay: delay, edit: edit}
	f.genres.Store([2]wave{a, b})
	f.revision.Store(11)
	clock := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		f.audit(t, r, "127.0.0.1:17834")
		if r.URL.Path != "/status" {
			t.Error("clock route changed")
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"deckError":"","decksAgeMs":1,"decks":[{"deck":1,"source":"local","sourceId":"local:1","stale":false,"observedAgeMs":1},{"deck":2,"source":"local","sourceId":"local:2","stale":false,"observedAgeMs":1}]}`))
	}))
	media := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		f.audit(t, r, "127.0.0.1:17846")
		x := f.genres.Load().([2]wave)
		if r.URL.Path == "/status" {
			var tracks []map[string]any
			for _, d := range x {
				tracks = append(tracks, map[string]any{"deck": d.Deck, "sourceId": d.SourceID, "generation": d.Generation,
					"ageMs": 2, "title": "Deliberately identical display name", "durationMs": d.DurationMS, "waveform": true})
			}
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{"deckMediaV1": map[string]any{"decks": tracks}})
			return
		}
		for _, d := range x {
			if r.URL.Path != fmt.Sprintf("/engine-media/%d/%s/waveform", d.Deck, d.Generation) {
				continue
			}
			if f.delay != nil {
				f.delay(d)
			}
			w.Header().Set("Content-Type", "application/json")
			w.Header().Set("X-EngineX-Media-Deck", fmt.Sprint(d.Deck))
			w.Header().Set("X-EngineX-Media-Generation", d.Generation)
			if f.edit != nil {
				f.edit(&d, w.Header())
			}
			_ = json.NewEncoder(w).Encode(d)
			return
		}
		t.Errorf("unadvertised or audio path reached source: %s", r.URL.Path)
		http.NotFound(w, r)
	}))
	t.Cleanup(clock.Close)
	t.Cleanup(media.Close)
	f.h = bridge.New(bridge.Config{Client: clock.Client(), Upstream: clock.URL, Authority: "127.0.0.1:17835",
		Assets: http.NotFoundHandler(), MediaEndpoint: func() (string, string, uint64) {
			return media.URL, "127.0.0.1:17846", f.revision.Load()
		}})
	return f
}

func (f *fixture) panel(method, p string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, "http://127.0.0.1:17835"+p, nil)
	w := httptest.NewRecorder()
	f.h.ServeHTTP(w, req)
	return w
}

func (f *fixture) advertised(t *testing.T, generations ...string) {
	t.Helper()
	for end := time.Now().Add(2 * time.Second); time.Now().Before(end); time.Sleep(15 * time.Millisecond) {
		w := f.panel("GET", "/api/status")
		found := w.Code == 200
		for _, g := range generations {
			found = found && strings.Contains(w.Body.String(), `"generation":"`+g+`"`)
		}
		if found {
			return
		}
	}
	t.Fatal("expected fresh matching media was not advertised")
}

func readWave(t *testing.T, w *httptest.ResponseRecorder, exact wave) {
	t.Helper()
	var d wave
	if w.Code != 200 || w.Header().Get("Content-Type") != "application/json" || json.Unmarshal(w.Body.Bytes(), &d) != nil ||
		d.SourceID != exact.SourceID || d.Deck != exact.Deck || d.Generation != exact.Generation ||
		d.DurationMS != exact.DurationMS || d.BinsPerSecond != exact.BinsPerSecond || d.Kind != exact.Kind || d.CoverageMS != exact.CoverageMS || !bytes.Equal(d.Bands, exact.Bands) {
		t.Fatalf("wave not byte-exact for deck %d generation %s (HTTP %d)", exact.Deck, exact.Generation, w.Code)
	}
	if bytes.Contains(w.Body.Bytes(), []byte(`"rms"`)) || bytes.Contains(w.Body.Bytes(), []byte(`"peaks"`)) {
		t.Fatal("bridge synthesized extra analysis")
	}
}

func asset(d wave) string { return fmt.Sprintf("%s%d/%s/waveform", prefix, d.Deck, d.Generation) }

func TestNativeRGBWireAcrossEntireKnownDeckPair(t *testing.T) {
	a, b := analysis(1, 248000, 1024), analysis(2, 322000, 1024)
	f := newFixture(t, a, b, nil, nil)
	f.advertised(t, genA, genB)
	readWave(t, f.panel("GET", asset(a)), a)
	readWave(t, f.panel("GET", asset(b)), b)
	for _, p := range []string{
		"/api/engine-media/1/" + genB + "/waveform",
		"/api/engine-media/1/" + genA + "/audio",
		"/api/engine-media/1/" + genA + "/file",
		asset(a) + "?media=raw",
	} {
		if w := f.panel("GET", p); w.Code != 404 {
			t.Errorf("non-exact asset accepted: %s (%d)", p, w.Code)
		}
	}
	if w := f.panel("POST", asset(a)); w.Code != 405 {
		t.Fatal("read-only waveform route accepted a write")
	}
}

func TestNativeWaveMalformedDeclinesWithoutAUsableAsset(t *testing.T) {
	for _, test := range []struct {
		name string
		edit func(*wave, http.Header)
		want int
	}{
		{"wrong response deck", func(_ *wave, h http.Header) { h.Set("X-EngineX-Media-Deck", "2") }, 404},
		{"wrong response generation", func(_ *wave, h http.Header) { h.Set("X-EngineX-Media-Generation", genB) }, 404},
		{"old body generation", func(w *wave, _ http.Header) { w.Generation = genB }, 502},
		{"wrong body deck", func(w *wave, _ http.Header) { w.Deck = 2 }, 502},
		{"wrong body schema", func(w *wave, _ http.Header) { w.Encoding = "pcm" }, 502},
		{"short wire data", func(w *wave, _ http.Header) { w.Bands = w.Bands[:99] }, 502},
		{"wrong wire MIME", func(_ *wave, h http.Header) { h.Set("Content-Type", "audio/mpeg") }, 502},
		{"size cap", func(_ *wave, h http.Header) { h.Set("Content-Length", "2097153") }, 502},
	} {
		t.Run(test.name, func(t *testing.T) {
			a, b := analysis(1, 248000, 1024), analysis(2, 322000, 1024)
			f := newFixture(t, a, b, nil, test.edit)
			f.advertised(t, genA, genB)
			if w := f.panel("GET", asset(a)); w.Code != test.want {
				t.Fatalf("malformed response was not rejected (HTTP %d)", w.Code)
			}
		})
	}
}

func TestLateNativePayloadCannotPopulateASameTitleNewTrack(t *testing.T) {
	for _, changePeer := range []bool{false, true} {
		t.Run(fmt.Sprintf("change-peer=%t", changePeer), func(t *testing.T) {
			started, release := make(chan struct{}), make(chan struct{})
			var signal sync.Once
			unblock := func() { signal.Do(func() { close(release) }) }
			a, b := analysis(1, 248000, 1024), analysis(2, 322000, 1024)
			f := newFixture(t, a, b, func(w wave) {
				if w.Generation == genA {
					close(started)
					<-release
				}
			}, nil)
			defer unblock()
			f.advertised(t, genA, genB)
			waiting := make(chan *httptest.ResponseRecorder, 1)
			go func() { waiting <- f.panel("GET", asset(a)) }()
			select {
			case <-started:
			case <-time.After(time.Second):
				t.Fatal("fixture did not receive start")
			}
			a2 := analysis(1, 514000, 1024)
			a2.Generation = genA2
			if changePeer {
				f.revision.Add(1)
			}
			f.genres.Store([2]wave{a2, b})
			f.advertised(t, genA2, genB)
			unblock()
			select {
			case old := <-waiting:
				if old.Code != 404 {
					t.Fatalf("late native payload returned HTTP %d; expected a cleared obsolete generation", old.Code)
				}
			case <-time.After(time.Second):
				t.Fatal("fixture did not finish")
			}
			readWave(t, f.panel("GET", asset(a2)), a2)
			readWave(t, f.panel("GET", asset(b)), b)
		})
	}
}

// Run strict cases after a production candidate opts into the new r4 contract:
// OZL_ENFORCE_NATIVE_R4=1 go test ./tests/engine-native-wave -count=1
func strictR4(t *testing.T) {
	t.Helper()
	if os.Getenv("OZL_ENFORCE_NATIVE_R4") != "1" {
		t.Skip("strict new r4 contract; frozen 0.6.10 does not meet this guard")
	}
}

func TestNativeLongR4OverviewAllowsItsGenuineSubHzBins(t *testing.T) {
	strictR4(t)
	a, b := analysis(1, 1440950, 1024), analysis(2, 322000, 1024)
	a.Kind, a.CoverageMS, a.BinsPerSecond = "native-overview", 1440000, 1024.0/1440
	f := newFixture(t, a, b, nil, nil)
	f.advertised(t, genA, genB)
	if a.BinsPerSecond >= 1 {
		t.Fatal("fixture does not exercise genuine long-track bin count")
	}
	readWave(t, f.panel("GET", asset(a)), a)
}

func TestNativeWaveWrongSourceIsRejectedAtTheBridge(t *testing.T) {
	strictR4(t)
	a, b := analysis(1, 248000, 1024), analysis(2, 322000, 1024)
	f := newFixture(t, a, b, nil, func(w *wave, _ http.Header) { w.SourceID = "local:2" })
	f.advertised(t, genA, genB)
	if w := f.panel("GET", asset(a)); w.Code != 502 && w.Code != 404 {
		t.Fatalf("wrong native source passed through bridge (HTTP %d)", w.Code)
	}
}
