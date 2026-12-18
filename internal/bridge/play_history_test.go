package bridge

import (
	"context"
	"net/http"
	"net/http/httptest"
	"ozl.dmx.studio/internal/playhistory"
	"sync/atomic"
	"testing"
	"time"
)

func TestHistorySourceRealObservationsNotGatewayPolls(t *testing.T) {
	var phase atomic.Int32
	var calls atomic.Int32
	clock := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/status" || r.Method != "GET" || r.Host != "127.0.0.1:17834" {
			t.Error("unexpected clock route")
		}
		k := phase.Load()
		row := nowClockRow(1, true)
		row["at"] = 100_000 + int(k)*10
		row["observedAgeMs"] = 20 + int(k)*10
		if k == 2 {
			delete(row, "cue")
		}
		if k == 3 {
			row["stale"] = true
		}
		if k == 4 {
			row["source"] = "peer"
		}
		if k == 5 {
			row["playing"] = false
		}
		writeNowStatus(w, map[string]any{"deckError": "", "decksAgeMs": 10, "bluetooth": map[string]any{"connected": true, "assignLayer": "deck1"}, "decks": []map[string]any{row}})
	}))
	defer clock.Close()
	media := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.URL.Path != "/status" || r.Method != "GET" || r.Host != "127.0.0.1:17846" {
			t.Error("unexpected art, history or audio request")
		}
		rows := []map[string]any{nowMediaRow(1, nowGenA, "Track", "Artist", true)}
		if phase.Load() == 6 {
			rows = nil
		}
		writeNowStatus(w, map[string]any{"deckMediaV1": map[string]any{"decks": rows}})
	}))
	defer media.Close()
	read := NewPlaybackHistorySource(clock.Client(), func() (string, string) { return clock.URL, "127.0.0.1:17834" }, func() (string, string, uint64) { return media.URL, "127.0.0.1:17846", 17 })
	for i := 0; i <= 6; i++ {
		phase.Store(int32(i))
		f := read(context.Background())
		if i == 0 || i == 1 || i == 5 {
			if len(f.Inputs) != 1 || f.Epoch != 17 {
				t.Fatalf("phase=%d not bound: %+v", i, f)
			}
			d := f.Inputs[0]
			if d.Stamp != 99980 || d.Kind != playhistory.DeckTrack || d.Deck != 1 || d.Title != "Track" || d.Generation != nowGenA || f.At.Sub(d.ObservedAt) < 30*time.Millisecond || (d.Mode == playhistory.Paused) != (i == 5) {
				t.Fatalf("wrong observed data phase=%d %+v", i, d)
			}
		} else if len(f.Inputs) != 0 {
			t.Fatalf("phase=%d stale/peer/no real metadata unexpectedly produced a source: %+v", i, f.Inputs)
		}
	}
	if calls.Load() != 7 {
		t.Fatal("unexpected number of status reads")
	}
}
