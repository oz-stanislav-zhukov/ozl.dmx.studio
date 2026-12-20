package bridge

import (
	"context"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"

	"ozl.dmx.studio/internal/ny27nowplaying"
	"ozl.dmx.studio/internal/webassets"
)

// The real Studio bridge and embedded renderer. Only their upstream clock,
// deck metadata and art are local fixtures. No device or service credentials.
func TestEngineGeneratedCoverBrowserFixture(t *testing.T) {
	if os.Getenv("OZL_COVER_PARITY_BROWSER") != "1" {
		t.Skip("opt-in isolated Studio and NY27 browser proof")
	}
	dir := t.TempDir()
	p := filepath.Join(dir, "reference.png")
	f, err := os.Create(p)
	if err != nil {
		t.Fatal(err)
	}
	img := image.NewRGBA(image.Rect(0, 0, 84, 84))
	for y := 0; y < 84; y++ {
		for x := 0; x < 84; x++ {
			pix := color.RGBA{R: 18, G: 112, B: 201, A: 255}
			if (x-27)*(x-27)+(y-28)*(y-28) < 18*18 {
				pix = color.RGBA{R: 240, G: 172, B: 39, A: 255}
			}
			if x > 33 && y > 41 && (x+y)%19 > 8 {
				pix = color.RGBA{R: 23, G: 47, B: 112, A: 255}
			}
			img.SetRGBA(x, y, pix)
		}
	}
	if err := png.Encode(f, img); err != nil {
		t.Fatal(err)
	}
	f.Close()
	nativeCover, err := os.ReadFile(p)
	if err != nil {
		t.Fatal(err)
	}
	for n, art := range map[string][]byte{
		"6A.jpg": ny27nowplaying.GeneratedCover("6A"), "10A.jpg": ny27nowplaying.GeneratedCover("10A"),
		"neutral.jpg": ny27nowplaying.GeneratedCover(""), "real.jpg": ny27nowplaying.RealCover(nativeCover, "image/png"),
	} {
		if len(art) == 0 {
			t.Fatal("empty Go fixture", n)
		}
		if err := os.WriteFile(filepath.Join(dir, n), art, 0600); err != nil {
			t.Fatal(err)
		}
	}

	var phase atomic.Int32
	var artReads atomic.Int32
	const metrics = "{\"running\":false,\"config\":{},\"deckError\":\"\",\"decksAgeMs\":20,\"decks\":[{\"deck\":1,\"sourceId\":\"local:1\",\"observedAgeMs\":10,\"stale\":false},{\"deck\":2,\"sourceId\":\"local:2\",\"observedAgeMs\":10,\"stale\":false}],\"system\":{\"available\":true,\"cpuPercent\":44}}"
	clock := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" || r.URL.Path != "/status" {
			t.Errorf("unexpected fixture clock read %s %s", r.Method, r.URL)
			http.NotFound(w, r)
			return
		}
		jsonFixture(w, metrics)
	}))
	defer clock.Close()
	companion := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" || r.Host != "127.0.0.1:17846" {
			t.Errorf("unexpected fixture media read %s", r.URL)
			http.NotFound(w, r)
			return
		}
		switch r.URL.Path {
		case "/status":
			k, title := "6A", "Local Track One"
			switch phase.Load() {
			case 1:
				title = "Same key, different local title"
			case 3:
				k = "C minor"
			case 4:
				jsonFixture(w, "{\"deckMediaV1\":{\"decks\":[]}}")
				return
			}
			w.Header().Set("Content-Type", "application/json")
			age := 20.0
			d := []mediaTrack{
				{Deck: 1, SourceID: "local:1", Generation: "cover_a1", AgeMS: &age, Title: title, Artist: "Local Artist", Key: k, Artwork: phase.Load() == 2},
				{Deck: 2, SourceID: "local:2", Generation: "cover_b2", AgeMS: &age, Title: "Local Track Two", Artist: "Local Artist", Key: "10A"},
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"deckMediaV1": map[string]any{"decks": d}})
		case "/engine-media/1/cover_a1/artwork":
			artReads.Add(1)
			assetHeaders(w, "1", "cover_a1")
			w.Header().Set("Content-Type", "image/png")
			_, _ = w.Write(nativeCover)
		default:
			t.Errorf("generated art reached the companion: %s", r.URL)
			http.NotFound(w, r)
		}
	}))
	defer companion.Close()
	start := func(assets http.Handler) *httptest.Server {
		app := httptest.NewUnstartedServer(nil)
		cfg := testConfig(clock)
		cfg.Authority = app.Listener.Addr().String()
		cfg.Assets = assets
		cfg.Version = "cover-parity-fixture"
		cfg.MediaEndpoint = func() (string, string, uint64) { return companion.URL, "127.0.0.1:17846", 1 }
		bridge := New(cfg)
		app.Config.Handler = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if n, ok := map[string]int32{
				"/__qa_cover/retitle": 1, "/__qa_cover/real": 2,
				"/__qa_cover/unknown": 3, "/__qa_cover/empty": 4,
			}[r.URL.Path]; ok && r.Method == http.MethodGet && r.Host == cfg.Authority {
				phase.Store(n)
				w.WriteHeader(http.StatusNoContent)
				return
			}
			bridge.ServeHTTP(w, r)
		})
		app.Start()
		return app
	}
	product := start(webassets.Handler())
	defer product.Close()
	legacyDist := os.Getenv("OZL_COVER_LEGACY_STUDIO_DIST")
	if legacyDist == "" {
		t.Fatal("set OZL_COVER_LEGACY_STUDIO_DIST to the verified .22 embedded dist")
	}
	legacy := start(http.FileServer(http.Dir(legacyDist)))
	defer legacy.Close()
	root, err := filepath.Abs("../..")
	if err != nil {
		t.Fatal(err)
	}
	ctx, stop := context.WithTimeout(context.Background(), 70*time.Second)
	defer stop()
	cmd := exec.CommandContext(ctx, "node", "tests/engine-cover-parity-browser.mjs", product.URL, legacy.URL, dir)
	cmd.Dir = root
	o, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("isolated Edge parity fixture: %v\n%s", err, o)
	}
	if artReads.Load() != 1 {
		t.Errorf("expected exactly one real upstream art read; got %d", artReads.Load())
	}
	t.Logf("%s", o)
}
