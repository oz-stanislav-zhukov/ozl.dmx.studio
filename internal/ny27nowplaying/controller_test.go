package ny27nowplaying

import (
	"context"
	"net/http"
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"
)

func testObserved(_ context.Context) Sample {
	return Sample{Bound: func() bool { return true }, Decks: []ObservedDeck{
		{Deck: 1, Generation: "fixture_generation", Title: "Local test title", Until: time.Now().Add(time.Second)},
	}}
}

func waitReport(t *testing.T, c *Controller, state State) {
	t.Helper()
	for end := time.Now().Add(2 * time.Second); time.Now().Before(end); time.Sleep(10 * time.Millisecond) {
		if c.Report().State == state {
			return
		}
	}
	t.Fatalf("state is %v, expected %v", c.Report(), state)
}

func TestControllerDefaultOffPersistsAndPublishesOnlyWhenEnabled(t *testing.T) {
	path := t.TempDir()
	var reads, writes atomic.Int32
	p := fixturePublisher(t, func(w http.ResponseWriter, _ *http.Request) {
		writes.Add(1)
		w.WriteHeader(http.StatusNoContent)
	})
	read := func(ctx context.Context) Sample {
		reads.Add(1)
		return testObserved(ctx)
	}
	c := NewController(path, p, read)
	if c.Report() != (Report{Configured: true, Enabled: false, State: Disabled}) {
		t.Fatal("provisioned token must not opt in")
	}
	ctx, stop := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { c.Run(ctx); close(done) }()
	defer func() {
		stop()
		<-done
	}()
	if reads.Load() != 0 || writes.Load() != 0 {
		t.Fatal("default-off process did work")
	}
	if r, ok := c.SetEnabled(true); !ok || r.State != Waiting || !r.Enabled {
		t.Fatalf("enable did not persist: %+v", r)
	}
	waitReport(t, c, Active)
	if writes.Load() != 1 || NewController(path, p, read).Report().State != Waiting {
		t.Fatal("actual acknowledgement or persisted consent was lost")
	}
	if r, ok := c.SetEnabled(false); !ok || r.Enabled || r.State != Disabled {
		t.Fatalf("disable did not persist: %+v", r)
	}
	if r, ok := c.SetEnabled(true); !ok || !r.Enabled || !func() bool {
		report, accepted := c.SetEnabled(false)
		return accepted && !report.Enabled
	}() {
		t.Fatal("repeat switches failed")
	}
	if data, err := os.ReadFile(filepath.Join(path, "ny27-now-playing.json")); err != nil || string(data) != "false\n" ||
		NewController(path, p, read).Report().Enabled || writes.Load() != 1 {
		t.Fatal("persisted OFF must store only a boolean and not send another request")
	}
}

func TestControllerCancelsInFlightAndRejectsMissingOrBrokenSettings(t *testing.T) {
	path := t.TempDir()
	missing := NewController(path, nil, testObserved)
	if r, ok := missing.SetEnabled(true); ok || r.Enabled || r.State != NotConfigured {
		t.Fatal("unprovisioned control cannot enable")
	}
	if _, err := os.Stat(filepath.Join(path, "ny27-now-playing.json")); !os.IsNotExist(err) {
		t.Fatal("missing token should not write implicit consent")
	}
	begin, canceled := make(chan struct{}), make(chan struct{})
	pub := &Publisher{token: demoToken, client: newClient(fixtureTransport(func(r *http.Request) (*http.Response, error) {
		close(begin)
		<-r.Context().Done()
		close(canceled)
		return nil, r.Context().Err()
	}))}
	c := NewController(path, pub, testObserved)
	ctx, stop := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { c.Run(ctx); close(done) }()
	defer func() { stop(); <-done }()
	if _, ok := c.SetEnabled(true); !ok {
		t.Fatal("cannot enable mock")
	}
	select {
	case <-begin:
	case <-time.After(time.Second):
		t.Fatal("mock transport did not start")
	}
	if r, ok := c.SetEnabled(false); !ok || r.State != Disabled {
		t.Fatal("could not disable locally")
	}
	select {
	case <-canceled:
	case <-time.After(time.Second):
		t.Fatal("disable did not cancel owned transport")
	}
	if err := os.WriteFile(filepath.Join(path, "ny27-now-playing.json"), []byte("invalid\n"), 0600); err != nil {
		t.Fatal(err)
	}
	invalid := NewController(path, pub, testObserved)
	if r, ok := invalid.SetEnabled(true); ok || r.Enabled || r.State != SettingsError {
		t.Fatal("corrupt preference is not verified consent")
	}
}

func TestControllerOnlyMarksActiveAfterServerAcceptance(t *testing.T) {
	p := fixturePublisher(t, func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusUnauthorized) })
	c := NewController(t.TempDir(), p, testObserved)
	ctx, stop := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { c.Run(ctx); close(done) }()
	defer func() { stop(); <-done }()
	if r, ok := c.SetEnabled(true); !ok || r.State != Waiting {
		t.Fatal("turning on alone is not evidence of publication")
	}
	waitReport(t, c, Rejected)
}
