package bridge

import (
	"bytes"
	"encoding/json"
	"image"
	"image/png"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

const clockFixture = `{"running":false,"config":{},"deckError":"","decksAgeMs":20,"decks":[{"deck":1,"sourceId":"local:1","observedAgeMs":10,"stale":false}],"system":{"available":true,"cpuPercent":44}}`
const reportFixture = `{"deckMediaV1":{"decks":[{"deck":1,"sourceId":"local:1","generation":"a_R2","ageMs":20,"title":"Real fixture title","artist":"Artist","artwork":true,"waveform":true}]}}`
const waveformFixture = `{"version":1,"deck":1,"sourceId":"local:1","generation":"a_R2","durationMs":1000,"binsPerSecond":4,"encoding":"uint8","peaks":[0,64,128,255]}`

func requestMedia(h http.Handler, method, path string, edit func(*http.Request)) *httptest.ResponseRecorder {
	q := httptest.NewRequest(method, "http://127.0.0.1:17835"+path, nil)
	if edit != nil {
		edit(q)
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, q)
	return w
}

func jsonFixture(w http.ResponseWriter, data string) {
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write([]byte(data))
}

func bridgeWithMedia(t *testing.T, companion http.HandlerFunc) (http.Handler, *httptest.Server) {
	t.Helper()
	clock := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" || r.URL.Path != "/status" || r.Host != "127.0.0.1:17834" {
			t.Errorf("clock route changed: %s %s %s", r.Method, r.Host, r.URL)
		}
		jsonFixture(w, clockFixture)
	}))
	media := httptest.NewServer(companion)
	t.Cleanup(clock.Close)
	t.Cleanup(media.Close)
	c := testConfig(clock)
	c.MediaEndpoint = func() (string, string, uint64) { return media.URL, "127.0.0.1:17846", 1 }
	return New(c), media
}

func waitMedia(t *testing.T, h http.Handler, generation string) {
	t.Helper()
	for until := time.Now().Add(2 * time.Second); time.Now().Before(until); time.Sleep(20 * time.Millisecond) {
		r := requestMedia(h, "GET", "/api/status", nil)
		if r.Code == 200 && strings.Contains(r.Body.String(), `"generation":"`+generation+`"`) {
			return
		}
	}
	t.Fatal("companion status was not merged")
}

func pngFixture(t *testing.T) []byte {
	t.Helper()
	var b bytes.Buffer
	if png.Encode(&b, image.NewRGBA(image.Rect(0, 0, 2, 2))) != nil {
		t.Fatal("test PNG generation")
	}
	return b.Bytes()
}
func assetHeaders(w http.ResponseWriter, deck, generation string) {
	w.Header().Set(assetDeckHeader, deck)
	w.Header().Set(assetGenerationHeader, generation)
}

func TestEngineMediaCompanionBridge(t *testing.T) {
	cover := pngFixture(t)
	var assets atomic.Int32
	h, _ := bridgeWithMedia(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Host != "127.0.0.1:17846" || r.Method != "GET" || r.URL.RawQuery != "" || r.Header.Get("Cookie") != "" || r.Header.Get("Origin") != "" || r.Header.Get("Authorization") != "" || r.Header.Get("Range") != "" {
			t.Errorf("unexpected forwarded request: %s %s", r.Host, r.URL)
		}
		switch r.URL.Path {
		case "/status":
			jsonFixture(w, reportFixture)
		case "/engine-media/1/a_R2/artwork":
			assets.Add(1)
			assetHeaders(w, "1", "a_R2")
			w.Header().Set("Content-Type", "image/png")
			w.Header().Set("Set-Cookie", "do_not_forward=1")
			_, _ = w.Write(cover)
		case "/engine-media/1/a_R2/waveform":
			assets.Add(1)
			assetHeaders(w, "1", "a_R2")
			jsonFixture(w, waveformFixture)
		default:
			t.Errorf("unexpected fixed path %q", r.URL.Path)
			http.NotFound(w, r)
		}
	})
	waitMedia(t, h, "a_R2")
	art := requestMedia(h, "GET", "/api/engine-media/1/a_R2/artwork", func(r *http.Request) {
		r.Header.Set("Origin", "http://127.0.0.1:17835")
		r.Header.Set("Cookie", "keep_local=1")
		r.Header.Set("Authorization", "keep-local")
		r.Header.Set("Range", "bytes=0-1")
	})
	if art.Code != 200 || art.Header().Get("Content-Type") != "image/png" || art.Header().Get("Cross-Origin-Resource-Policy") != "same-origin" ||
		art.Header().Get("Set-Cookie") != "" || !bytes.Equal(cover, art.Body.Bytes()) {
		t.Fatalf("bad cover reply %d %#v", art.Code, art.Header())
	}
	wave := requestMedia(h, "GET", "/api/engine-media/1/a_R2/waveform", nil)
	var decoded waveV1
	if wave.Code != 200 || json.Unmarshal(wave.Body.Bytes(), &decoded) != nil || decoded.Generation != "a_R2" || len(decoded.Peaks) != 4 || decoded.Peaks[3] != 255 {
		t.Fatalf("bad wave %d %s", wave.Code, wave.Body.String())
	}
	if assets.Load() != 2 {
		t.Errorf("wanted exactly two asset reads, got %d", assets.Load())
	}
}

func TestEngineMediaRejectsUnadvertisedAndOutOfScopeBeforeForwarding(t *testing.T) {
	var assets atomic.Int32
	h, _ := bridgeWithMedia(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/status" {
			jsonFixture(w, reportFixture)
			return
		}
		assets.Add(1)
		http.Error(w, "should not forward", 500)
	})
	waitMedia(t, h, "a_R2")
	const route = "/api/engine-media/1/a_R2/artwork"
	for _, tc := range []struct {
		method, path string
		edit         func(*http.Request)
		want         int
	}{
		{"POST", route, nil, 405}, {"HEAD", route, nil, 405}, {"GET", route + "?name=other", nil, 404},
		{"GET", "/api/engine-media/1/a%5fR2/artwork", nil, 404},
		{"GET", "/api/engine-media/1/../artwork", nil, 404},
		{"GET", "/api/engine-media/1//artwork", nil, 404},
		{"GET", "/api/engine-media/9/a_R2/artwork", nil, 404},
		{"GET", "/api/engine-media/1/a_R2/other", nil, 404},
		{"GET", "/api/engine-media/1/not-current/artwork", nil, 404},
		{"GET", "/api/engine-media/1/" + strings.Repeat("a", 65) + "/artwork", nil, 404},
		{"GET", route, func(r *http.Request) { r.Host = "other.invalid" }, 403},
		{"GET", route, func(r *http.Request) { r.Header.Set("Origin", "https://other.invalid") }, 403},
		{"GET", route, func(r *http.Request) { r.Header.Set("Sec-Fetch-Site", "cross-site") }, 403},
		{"GET", route, func(r *http.Request) { r.ContentLength = 1 }, 400},
	} {
		got := requestMedia(h, tc.method, tc.path, tc.edit)
		if got.Code != tc.want {
			t.Errorf("%s %s: got %d want %d", tc.method, tc.path, got.Code, tc.want)
		}
	}
	if assets.Load() != 0 {
		t.Fatal("invalid requests reached upstream")
	}
}

func TestEngineMediaUpstreamValidation(t *testing.T) {
	cover := pngFixture(t)
	for _, mode := range []string{"redirect", "mismatch", "missing-identity", "svg", "fake-image", "chunked-limit", "wave-mismatch", "wave-extra-field"} {
		t.Run(mode, func(t *testing.T) {
			var untrusted atomic.Int32
			h, _ := bridgeWithMedia(t, func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path == "/status" {
					jsonFixture(w, reportFixture)
					return
				}
				if r.URL.Path == "/never" {
					untrusted.Add(1)
					return
				}
				if mode == "redirect" {
					http.Redirect(w, r, "/never", 302)
					return
				}
				if mode != "missing-identity" {
					gen := "a_R2"
					if mode == "mismatch" {
						gen = "other"
					}
					assetHeaders(w, "1", gen)
				}
				switch mode {
				case "svg":
					w.Header().Set("Content-Type", "image/svg+xml")
					_, _ = w.Write([]byte("<svg/>"))
				case "fake-image":
					w.Header().Set("Content-Type", "image/png")
					_, _ = w.Write([]byte("not PNG"))
				case "chunked-limit":
					w.Header().Set("Content-Type", "image/png")
					w.WriteHeader(200)
					w.(http.Flusher).Flush()
					_, _ = w.Write(make([]byte, maxArtworkBytes+1))
				case "wave-mismatch":
					jsonFixture(w, strings.Replace(waveformFixture, `"generation":"a_R2"`, `"generation":"wrong"`, 1))
				case "wave-extra-field":
					jsonFixture(w, strings.Replace(waveformFixture, "{", `{"path":"private",`, 1))
				default:
					w.Header().Set("Content-Type", "image/png")
					_, _ = w.Write(cover)
				}
			})
			waitMedia(t, h, "a_R2")
			kind := "artwork"
			if strings.HasPrefix(mode, "wave-") {
				kind = "waveform"
			}
			got := requestMedia(h, "GET", "/api/engine-media/1/a_R2/"+kind, nil)
			want := 502
			if mode == "mismatch" || mode == "missing-identity" {
				want = 404
			}
			if got.Code != want || untrusted.Load() != 0 || got.Header().Get("Location") != "" {
				t.Fatalf("bad upstream handling: status=%d redirects=%d", got.Code, untrusted.Load())
			}
		})
	}
}

// A stale or disconnected clock never receives media even from a running companion.
func TestMergeMediaRequiresActualFreshMatchingDeck(t *testing.T) {
	age := 20.0
	track := mediaTrack{Deck: 1, SourceID: "local:1", Generation: "a_R2", AgeMS: &age, Title: "Track A", Artwork: true}
	for _, clock := range []string{
		strings.Replace(clockFixture, `"stale":false`, `"stale":true`, 1),
		strings.Replace(clockFixture, `"local:1"`, `"peer:1"`, 1),
		strings.Replace(clockFixture, `"decksAgeMs":20`, `"decksAgeMs":2000`, 1),
		strings.Replace(clockFixture, `"deckError":""`, `"deckError":"offline"`, 1),
	} {
		out := mergeEngineMedia([]byte(clock), []mediaTrack{track})
		if string(out) != clock {
			t.Fatalf("injected media into mismatched clock: %s", out)
		}
	}
}

func TestSlowOrFailedReadKeepsDeckCard(t *testing.T) {
	dmx := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { jsonFixture(w, clockFixture) }))
	defer dmx.Close()
	var broken atomic.Bool
	var failed atomic.Int32
	companion := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if broken.Load() {
			failed.Add(1)
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		time.Sleep(700 * time.Millisecond) // slower than the old 500 ms limit
		jsonFixture(w, reportFixture)
	}))
	defer companion.Close()
	c := testConfig(dmx)
	c.MediaEndpoint = func() (string, string, uint64) { return companion.URL, "127.0.0.1:17846", 1 }
	h := New(c)
	waitMedia(t, h, "a_R2")
	broken.Store(true)
	for until := time.Now().Add(3 * time.Second); failed.Load() < 2; time.Sleep(20 * time.Millisecond) {
		if time.Now().After(until) {
			t.Fatal("companion was not retried")
		}
		if !strings.Contains(requestMedia(h, "GET", "/api/status", nil).Body.String(), "a_R2") {
			t.Fatal("a failed read blanked the deck card")
		}
	}
}

func TestMediaCacheDoesNotSurviveConnectionRevision(t *testing.T) {
	doneCover := pngFixture(t)
	dmx := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { jsonFixture(w, clockFixture) }))
	defer dmx.Close()
	oldArt := make(chan struct{})
	release := make(chan struct{})
	done := make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/status" {
			jsonFixture(w, reportFixture)
			return
		}
		if r.URL.Path == "/engine-media/1/a_R2/artwork" {
			close(oldArt)
			select {
			case <-release:
			case <-r.Context().Done():
				return
			}
			assetHeaders(w, "1", "a_R2")
			w.Header().Set("Content-Type", "image/png")
			_, _ = w.Write(doneCover)
		}
	}))
	defer server.Close()
	newServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/status" {
			t.Errorf("new device received stale asset request %s", r.URL)
			http.NotFound(w, r)
			return
		}
		jsonFixture(w, strings.Replace(reportFixture, "a_R2", "b_R3", 1))
	}))
	defer newServer.Close()
	var rev atomic.Uint64
	rev.Store(1)
	c := testConfig(dmx)
	c.MediaEndpoint = func() (string, string, uint64) {
		if id := rev.Load(); id == 1 {
			return server.URL, "127.0.0.1:17846", id
		}
		return newServer.URL, "127.0.0.1:17846", rev.Load()
	}
	h := New(c)
	waitMedia(t, h, "a_R2")
	result := make(chan int, 1)
	go func() {
		result <- requestMedia(h, "GET", "/api/engine-media/1/a_R2/artwork", nil).Code
		close(done)
	}()
	select {
	case <-oldArt:
	case <-time.After(2 * time.Second):
		close(release)
		t.Fatal("old asset never started")
	}
	rev.Store(2)
	waitMedia(t, h, "b_R3")
	close(release)
	select {
	case code := <-result:
		if code != 404 {
			t.Errorf("late image from prior session returned %d", code)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("late image did not return")
	}
	if requestMedia(h, "GET", "/api/engine-media/1/a_R2/artwork", nil).Code != 404 {
		t.Fatal("prior generation remained visible after reconnect")
	}
	<-done
}
