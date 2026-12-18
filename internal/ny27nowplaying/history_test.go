package ny27nowplaying

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"ozl.dmx.studio/internal/playhistory"
	"path/filepath"
	"regexp"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestHistorySeparateKeyBoundOptIn(t *testing.T) {
	profile := t.TempDir()
	p := &Publisher{token: demoToken}
	var read HistorySource = func(context.Context) playhistory.Frame { return playhistory.Frame{} }
	if err := os.WriteFile(filepath.Join(profile, "ny27-now-playing.json"), []byte("{\"enabled\":true}"), 0600); err != nil {
		t.Fatal(err)
	}
	h := NewHistoryController(profile, p, read)
	if h.Report().Enabled || !h.Report().Configured || h.Report().State != Disabled {
		t.Fatalf("history was not independently off: %+v", h.Report())
	}
	if _, ok := h.SetEnabled(true); !ok {
		t.Fatal("opt-in failed")
	}
	b, e := os.ReadFile(h.path)
	if e != nil || strings.Contains(string(b), demoToken) || len(strings.TrimSpace(string(b))) != 67 {
		t.Fatal("invalid or plaintext credential in preference")
	}
	if !NewHistoryController(profile, p, read).Report().Enabled {
		t.Fatal("setting lost")
	}
	if NewHistoryController(profile, &Publisher{token: strings.Repeat("b", 64)}, read).Report().Enabled || NewHistoryController(profile, nil, read).Report().Enabled {
		t.Fatal("changed/absent key inherited history opt-in")
	}
	if _, ok := h.SetEnabled(false); !ok || NewHistoryController(profile, p, read).Report().Enabled {
		t.Fatal("opt-out not persisted")
	}
	if e := os.WriteFile(h.path, []byte("true"), 0600); e != nil {
		t.Fatal(e)
	}
	if NewHistoryController(profile, p, read).Report().Enabled {
		t.Fatal("legacy naked flag is not consent")
	}
}
func historySample(t time.Time, deck int, kind playhistory.Kind, title string) playhistory.Input {
	return playhistory.Input{Deck: deck, Kind: kind, Mode: playhistory.Playing, Generation: strings.Repeat("a", 32), Title: title, Artist: "Fixture", Stamp: t.UnixMilli(), ObservedAt: t}
}
func TestHistoryCaptureUnionNoBackfillAndSafeBluetooth(t *testing.T) {
	c := newHistoryCapture()
	zero := time.Unix(1_800_000_000, 0)
	c.since = zero
	apply := func(second int, inputs ...playhistory.Input) {
		c.sample(playhistory.Frame{At: zero.Add(time.Duration(second) * time.Second), Epoch: 1, Inputs: inputs})
	}
	row := func(i, deck int, k playhistory.Kind, title string) playhistory.Input {
		return historySample(zero.Add(time.Duration(i)*time.Second), deck, k, title)
	}
	apply(-1, row(-1, 1, playhistory.DeckTrack, "Private old play"))
	apply(0, row(0, 1, playhistory.DeckTrack, "A"))
	if _, ok := c.due(zero); ok {
		t.Fatal("pre-consent or unconfirmed play uploaded")
	}
	apply(1, row(1, 1, playhistory.DeckTrack, "A"), row(1, 2, playhistory.DeckTrack, "B"))
	apply(2, row(2, 1, playhistory.DeckTrack, "A"), row(2, 2, playhistory.DeckTrack, "B"))
	apply(3, row(3, 2, playhistory.DeckTrack, "B"), row(3, 0, playhistory.BluetoothInput, "Private device name"))
	apply(4, row(4, 0, playhistory.BluetoothInput, "Private device name"))
	apply(5)
	apply(17)
	if len(c.entries) != 3 {
		t.Fatalf("unexpected rows: %d", len(c.entries))
	}
	uuid := regexp.MustCompile("^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$")
	states := map[string]int64{}
	var maxUnion int64
	for i := 0; i < 3; i++ {
		w, ok := c.due(zero.Add(time.Minute))
		if !ok || !uuid.MatchString(w.ID) || !uuid.MatchString(w.SessionID) || w.SessionID != c.session {
			t.Fatal("bad IDs or missing entry")
		}
		states[w.Source+w.Title] = w.PlayedMS
		maxUnion = max(maxUnion, w.SessionPlayedMS)
		if w.Source == "bluetooth" && (w.Title != "" || w.Artist != "" || w.Deck != 0) {
			t.Fatal("BT disclosed identity or requires a fictional deck")
		}
		c.ack(w, zero.Add(time.Minute))
	}
	if len(c.entries) != 0 || states["trackA"] != 2000 || states["trackB"] != 2000 || states["bluetooth"] != 1000 || maxUnion != 4000 {
		t.Fatalf("bad persisted record lengths: %v union=%d", states, maxUnion)
	}
	apply(18, row(18, 1, playhistory.DeckTrack, "C:/private/path.aiff"))
	apply(19, row(19, 1, playhistory.DeckTrack, "C:/private/path.aiff"))
	if _, ok := c.due(zero.Add(time.Hour)); ok {
		t.Fatal("private path accepted as title")
	}
}
func TestHistoryRemoteWireAndFailures(t *testing.T) {
	for _, code := range []int{204, 400, 401, 409, 429, 503, 307} {
		p := &Publisher{token: demoToken}
		calls := 0
		p.client = newClient(fixtureTransport(func(r *http.Request) (*http.Response, error) {
			calls++
			if r.URL.String() != historyURL || r.Method != "POST" || r.Header.Get("Authorization") != "Bearer "+demoToken || r.Header.Get("Content-Type") != "application/json" || r.Header.Get("Cookie") != "" || r.Header.Get("Origin") != "" {
				t.Fatal("incorrect destination, credentials, method or headers")
			}
			var m map[string]any
			err := json.NewDecoder(r.Body).Decode(&m)
			if err != nil || len(m) != 8 || m["source"] != "bluetooth" || m["deck"] != float64(0) || m["title"] != nil || m["artist"] != nil {
				t.Fatalf("bad minimized envelope: %v", m)
			}
			h := make(http.Header)
			h.Set("Location", "https://never-follow.invalid/")
			h.Set("Retry-After", "5")
			return &http.Response{StatusCode: code, Header: h, Body: io.NopCloser(strings.NewReader("ignored"))}, nil
		}))
		out := p.postHistory(context.Background(), historyRecord{ID: playhistory.UUID(), SessionID: playhistory.UUID(), Source: "bluetooth", StartedAt: 17, EndedAt: 19, PlayedMS: 2, SessionPlayedMS: 2})
		if calls != 1 || out.ok != (code == 204) || out.permanent != (code == 401 || code == 307) || out.invalid != (code == 400 || code == 409) || (code == 429 && out.retry < time.Second) {
			t.Fatalf("code=%d calls=%d result=%+v", code, calls, out)
		}
	}
}
func TestHistoryDisabledDoesNotSampleAndCanStop(t *testing.T) {
	var reads, calls atomic.Int32
	sent := make(chan struct{}, 1)
	p := &Publisher{token: demoToken, client: newClient(fixtureTransport(func(r *http.Request) (*http.Response, error) {
		if r.URL.String() != historyURL {
			return &http.Response{StatusCode: 404, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(""))}, nil
		}
		calls.Add(1)
		select {
		case sent <- struct{}{}:
		default:
		}
		return &http.Response{StatusCode: 204, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(""))}, nil
	}))}
	h := NewHistoryController(t.TempDir(), p, func(context.Context) playhistory.Frame {
		reads.Add(1)
		at := time.Now()
		return playhistory.Frame{At: at, Epoch: 1, Inputs: []playhistory.Input{historySample(at, 1, playhistory.DeckTrack, "Fixture only")}}
	})
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { h.Run(ctx); close(done) }()
	defer func() { cancel(); <-done }()
	time.Sleep(50 * time.Millisecond)
	if reads.Load() != 0 || calls.Load() != 0 {
		t.Fatal("disabled public history accessed data")
	}
	if _, ok := h.SetEnabled(true); !ok {
		t.Fatal("enable failed")
	}
	select {
	case <-sent:
	case <-time.After(5 * time.Second):
		t.Fatal("no history after confirmed play")
	}
	if _, ok := h.SetEnabled(false); !ok {
		t.Fatal("disable failed")
	}
	r, n := reads.Load(), calls.Load()
	time.Sleep(1150 * time.Millisecond)
	if reads.Load() != r || calls.Load() != n {
		t.Fatal("sampling/publishing survived opt-out")
	}
}
func TestHistoryBadInputNeverPoisonsOtherDeck(t *testing.T) {
	c := newHistoryCapture()
	t0 := time.Now()
	c.since = t0
	for i := 0; i <= 2; i++ {
		at := t0.Add(time.Duration(i) * time.Second)
		c.sample(playhistory.Frame{At: at, Epoch: 1, Inputs: []playhistory.Input{historySample(at, 1, playhistory.DeckTrack, "Refused fixture"), historySample(at, 2, playhistory.DeckTrack, "OK fixture")}})
		if i == 1 {
			bad, ok := c.due(at)
			if !ok || bad.Deck != 1 {
				t.Fatal("no stub to reject")
			}
			c.invalid(bad.ID)
		}
	}
	good, ok := c.due(t0.Add(time.Minute))
	if !ok || good.Deck != 2 || good.PlayedMS != 2000 {
		t.Fatal("malformed row stopped independent deck")
	}
	c.ack(good, t0.Add(time.Minute))
	c.sample(playhistory.Frame{At: t0.Add(15 * time.Second), Epoch: 1})
	if len(c.entries) != 0 {
		t.Fatal("bad rows retained after close")
	}
}
