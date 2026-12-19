package bridge

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

type presentationFixture struct {
	DeckMedia *mediaSummary `json:"deckMediaV1"`
	Visible   struct {
		Epoch string       `json:"epoch"`
		Decks []mediaTrack `json:"decks"`
	} `json:"deckPresentationV1"`
}

func readPresentation(t *testing.T, h http.Handler) presentationFixture {
	t.Helper()
	r := requestMedia(h, http.MethodGet, "/api/status", nil)
	var out presentationFixture
	if r.Code != http.StatusOK || json.Unmarshal(r.Body.Bytes(), &out) != nil {
		t.Fatalf("status failed: %d", r.Code)
	}
	return out
}

func waitPresentation(t *testing.T, h http.Handler, count int, timeout time.Duration) presentationFixture {
	t.Helper()
	for until := time.Now().Add(timeout); time.Now().Before(until); time.Sleep(20 * time.Millisecond) {
		if out := readPresentation(t, h); len(out.Visible.Decks) == count {
			return out
		}
	}
	t.Fatalf("wanted %d observed companion deck(s)", count)
	return presentationFixture{}
}

func TestPresentationSeparatesCompanionIdentityFromClockAndTransportEpoch(t *testing.T) {
	ordinary := strings.Replace(clockFixture, "\"deckError\":\"\"", "\"deckError\":\"transient\"", 1)
	ordinary = strings.TrimSuffix(ordinary, "}") + ",\"deckPresentationV1\":{\"epoch\":\"forged\",\"decks\":[{\"generation\":\"injected\"}]}}"
	primary := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" || r.URL.Path != "/status" {
			t.Errorf("unexpected primary action: %s %s", r.Method, r.URL.Path)
		}
		jsonFixture(w, ordinary)
	}))
	defer primary.Close()

	var mode atomic.Int32
	var revision atomic.Uint64
	revision.Store(17)
	companion := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" || r.URL.Path != "/status" || r.Host != "127.0.0.1:17846" {
			t.Errorf("unexpected companion read: %s %s", r.Method, r.URL.Path)
		}
		switch mode.Load() {
		case 1:
			http.Error(w, "temporary fixture failure", 502)
		case 2:
			jsonFixture(w, "{\"deckMediaV1\":{\"decks\":[]}}")
		default:
			jsonFixture(w, reportFixture)
		}
	}))
	defer companion.Close()

	conf := testConfig(primary)
	conf.MediaEndpoint = func() (string, string, uint64) { return companion.URL, "127.0.0.1:17846", revision.Load() }
	h := New(conf)
	old := waitPresentation(t, h, 1, time.Second)
	if old.DeckMedia != nil || old.Visible.Decks[0].Generation != "a_R2" || !strings.HasSuffix(old.Visible.Epoch, ":11") {
		t.Fatal("clock-independent witness changed legacy clock-correlated output")
	}

	mode.Store(1)
	time.Sleep(2 * mediaPollOK)
	gap := waitPresentation(t, h, 1, time.Second) // the last row ages instead of blanking
	if gap.Visible.Epoch != old.Visible.Epoch || gap.DeckMedia != nil {
		t.Fatal("temporary companion failure invented a new epoch or stale clock generation")
	}
	mode.Store(0)
	fresh := waitPresentation(t, h, 1, time.Second)
	if fresh.Visible.Epoch != old.Visible.Epoch {
		t.Fatal("retry moved the endpoint")
	}

	revision.Add(1)
	switched := readPresentation(t, h)
	if switched.Visible.Epoch == old.Visible.Epoch || len(switched.Visible.Decks) != 0 {
		t.Fatal("previous device data escaped into new endpoint epoch")
	}
	mode.Store(2)
	// Drain an optional poll started before the new empty-state fixture.
	time.Sleep(2 * mediaPollOK)
	cleared := waitPresentation(t, h, 0, time.Second)
	if !strings.HasSuffix(cleared.Visible.Epoch, ":12") || cleared.DeckMedia != nil {
		t.Fatal("observed unload should stay clear")
	}
}

func TestPresentationCannotKeepUnverifiedUpstreamField(t *testing.T) {
	body := []byte("{\"config\":{\"example\":1},\"deckPresentationV1\":{\"epoch\":\"injected\",\"decks\":[{\"generation\":\"old\"}]}}")
	if got := mergeDeckPresentation(body, "", mediaLocation{}, nil); string(got) != "{\"config\":{\"example\":1}}" {
		t.Fatal("unverified field survived without an authoritative witness")
	}
	if got := mergeDeckPresentation(body, strings.Repeat("a", 32), mediaLocation{revision: 2}, nil); !strings.Contains(string(got), "\"decks\":[]") ||
		strings.Contains(string(got), "injected") || !strings.Contains(string(got), "\"example\":1") {
		t.Fatal("empty authoritative witness must strip spoof and preserve unrelated configuration")
	}
}
