package bridge

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"

	"ozl.dmx.studio/internal/webassets"
)

// Browser proof through the same production Go bridge, with just the two
// upstream services replaced by local fixtures. Run explicitly on Windows.
func TestEngineMediaBrowserFixture(t *testing.T) {
	if os.Getenv("OZL_ENGINE_MEDIA_BROWSER") != "1" {
		t.Skip("opt-in isolated Edge integration")
	}
	clock := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet || r.Host != "127.0.0.1:17834" || r.URL.Path != "/status" {
			t.Errorf("unexpected fixture clock request %s", r.URL)
			w.WriteHeader(400)
			return
		}
		jsonFixture(w, clockFixture)
	}))
	defer clock.Close()
	cover := pngFixture(t)
	companion := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet || r.Host != "127.0.0.1:17846" {
			t.Errorf("unexpected fixture media request %s", r.URL)
			w.WriteHeader(400)
			return
		}
		switch r.URL.Path {
		case "/status":
			jsonFixture(w, reportFixture)
		case "/engine-media/1/a_R2/artwork":
			assetHeaders(w, "1", "a_R2")
			w.Header().Set("Content-Type", "image/png")
			_, _ = w.Write(cover)
		default:
			http.NotFound(w, r)
		}
	}))
	defer companion.Close()
	app := httptest.NewUnstartedServer(nil)
	c := testConfig(clock)
	c.Authority = app.Listener.Addr().String()
	c.Assets = webassets.Handler()
	c.Version = "engine-media-fixture"
	c.MediaEndpoint = func() (string, string, uint64) { return companion.URL, "127.0.0.1:17846", 1 }
	app.Config.Handler = New(c)
	app.Start()
	defer app.Close()

	root, err := filepath.Abs("../..")
	if err != nil {
		t.Fatal(err)
	}
	ctx, stop := context.WithTimeout(context.Background(), 35*time.Second)
	defer stop()
	cmd := exec.CommandContext(ctx, "node", "tests/engine-companion-live.mjs", app.URL, "--fixture")
	cmd.Dir = root
	o, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("isolated Edge integration failed: %v\n%s", err, o)
	}
	t.Logf("%s", o)
}
