package ny27nowplaying

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	"ozl.dmx.studio/internal/playhistory"
)

func TestLiveProjectionRequiresConfirmedSentHistoryAndFreshPlayback(t *testing.T) {
	c := newHistoryCapture()
	at := time.Now()
	c.since = at
	add := func(i int, mode playhistory.Mode) {
		stamp := at.Add(time.Duration(i) * time.Millisecond)
		a := historySample(stamp, 1, playhistory.DeckTrack, "Synthetic fixture")
		a.Mode = mode
		c.sample(playhistory.Frame{At: stamp, Epoch: 9, Inputs: []playhistory.Input{a}})
	}
	add(0, playhistory.Playing)
	add(800, playhistory.Playing)
	if got := c.liveProjection(at.Add(time.Second)); len(got.rows) != 0 {
		t.Fatal("unacknowledged history claimed a public ref")
	}
	w, ok := c.due(at.Add(time.Second))
	if !ok {
		t.Fatal("missing synthetic durable event")
	}
	c.ack(w, at.Add(time.Second))
	got := c.liveProjection(at.Add(time.Second))
	if len(got.rows) != 1 || got.rows[0].ID != w.ID || got.rows[0].PlayedMS != 800 {
		t.Fatal("fresh acknowledged playback not projected")
	}
	add(1600, playhistory.Paused)
	if got := c.liveProjection(at.Add(1700 * time.Millisecond)); len(got.rows) != 0 {
		t.Fatal("paused snapshot remained live")
	}
	add(2400, playhistory.Playing)
	if got := c.liveProjection(at.Add(2450 * time.Millisecond)); len(got.rows) != 0 {
		t.Fatal("first post-pause sample did not confirm a new interval")
	}
	add(3200, playhistory.Playing)
	got = c.liveProjection(at.Add(3250 * time.Millisecond))
	if len(got.rows) != 1 || got.rows[0].ID != w.ID || got.rows[0].PlayedMS != 1600 {
		t.Fatal("resumed progress was split or credited paused time")
	}
	if got := c.liveProjection(at.Add(6200 * time.Millisecond)); len(got.rows) != 0 {
		t.Fatal("marker extrapolated beyond the evidence window")
	}
}

func TestLiveSenderEmptyOnPauseAndCancellationNoDurableWrite(t *testing.T) {
	have := make(chan historyLiveBody, 8)
	pub := &Publisher{token: demoToken, client: newClient(fixtureTransport(func(r *http.Request) (*http.Response, error) {
		if r.URL.String() != historyLiveURL || r.Method != "POST" || r.Header.Get("Authorization") != "Bearer "+demoToken {
			t.Error("unexpected non-fixture destination, method or credentials")
		}
		var body historyLiveBody
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Error(err)
		}
		have <- body
		return &http.Response{StatusCode: 204, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(""))}, nil
	}))}
	ctx, cancel := context.WithCancel(context.Background())
	wake := make(chan struct{}, 1)
	done := make(chan struct{})
	var guard sync.Mutex
	session, event := playhistory.UUID(), playhistory.UUID()
	state := historyLiveProjection{session: session}
	go func() {
		defer close(done)
		pub.runHistoryLive(ctx, wake, func(time.Time) historyLiveProjection {
			guard.Lock()
			defer guard.Unlock()
			return state
		})
	}()
	t.Cleanup(cancel)
	put := func(on bool) {
		guard.Lock()
		state.rows = nil
		if on {
			state.rows = []playhistory.LiveObservation{{ID: event, Deck: 2, PlayedMS: 3200, At: time.Now()}}
		}
		guard.Unlock()
		wake <- struct{}{}
	}
	expect := func(n int, seq uint64) historyLiveBody {
		t.Helper()
		select {
		case body := <-have:
			if len(body.Active) != n || body.SessionID != session || body.Sequence != seq || body.Version != 1 {
				t.Fatalf("bad live snapshot: %+v", body)
			}
			return body
		case <-time.After(2 * time.Second):
			t.Fatal("publisher did not send explicit live update")
		}
		return historyLiveBody{}
	}
	put(true)
	a := expect(1, 1)
	if a.Active[0].ID != event || a.Active[0].Deck != 2 {
		t.Fatal("wrong active deck")
	}
	put(false)
	if expect(0, 2).RunID != a.RunID {
		t.Fatal("pause didn't close original writer")
	}
	put(true)
	expect(1, 3)
	cancel()
	if expect(0, 4).RunID != a.RunID {
		t.Fatal("opt-out clear did not target original writer")
	}
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("publisher did not exit")
	}
}

func TestLiveSenderOldServerRefusalDoesNotStartRetriesOrWrites(t *testing.T) {
	var calls int
	p := &Publisher{token: demoToken, client: newClient(fixtureTransport(func(r *http.Request) (*http.Response, error) {
		calls++
		if r.URL.String() != historyLiveURL {
			t.Fatal("old-server probe touched actual durable history")
		}
		return &http.Response{StatusCode: 404, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(""))}, nil
	}))}
	wake := make(chan struct{}, 1)
	wake <- struct{}{}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	p.runHistoryLive(ctx, wake, func(now time.Time) historyLiveProjection {
		return historyLiveProjection{session: playhistory.UUID(), rows: []playhistory.LiveObservation{
			{ID: playhistory.UUID(), Deck: 1, PlayedMS: 5000, At: now},
		}}
	})
	if calls != 1 {
		t.Fatalf("unsupported endpoint got %d fixture writes", calls)
	}
}
