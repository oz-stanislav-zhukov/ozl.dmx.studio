package bridge

import (
	"context"
	"encoding/json"
	"math"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"ozl.dmx.studio/internal/ny27nowplaying"
)

func TestNY27TempoUsesFreshSameGenerationAndRealZero(t *testing.T) {
	f := setupNowFixture(t, nil)
	ctx := ny27nowplaying.WithDeckTempo(context.Background())
	f.clockDoc.Store([]map[string]any{
		nowClockRow(1, true, func(o map[string]any) { o["bpm"], o["currentBpm"], o["pitch"] = 128, 128, -5 }),
		nowClockRow(2, true, func(o map[string]any) { o["bpm"], o["currentBpm"], o["pitch"] = 64, 160, 0 }),
	})
	media := func(first string, age int) {
		t.Helper()
		a := nowMediaRow(1, first, "Tracks can share a title", "Same artist", false)
		b := nowMediaRow(2, nowGenC, "Other physical deck", "Artist", false)
		a["ageMs"], b["ageMs"] = age, age
		f.mediaDoc.Store([]map[string]any{a, b})
	}
	media(nowGenA, 600)
	first := f.read(ctx)
	if len(first.Decks) != 2 || first.Decks[0].BPM != nil || first.Decks[0].PitchPercent != nil ||
		first.Decks[0].Key != "5B" || first.Decks[0].DurationSeconds != 246 || first.Decks[0].CoverKind != "generated" {
		t.Fatalf("first generation must leave numeric fields unknown, preserve metadata")
	}
	media(nowGenA, 0)
	got := f.read(ctx)
	if len(got.Decks) != 2 {
		t.Fatal("expected both bound decks")
	}
	a, b := got.Decks[0], got.Decks[1]
	if a.BPM == nil || *a.BPM != 128 || a.PitchPercent == nil || *a.PitchPercent != 0 ||
		b.BPM == nil || *b.BPM != 160 || b.PitchPercent == nil || *b.PitchPercent != 150 {
		t.Fatal("wrong same-deck tempo; zero/default/other deck values crossed")
	}

	// Reuse the title and leave the clock on the same physical deck with the
	// old BPM. No track reference exists in the clock, so not even BPM alone
	// is allowed to cross the companion's reported generation or endpoint.
	media(nowGenB, 0)
	swap := f.read(ctx)
	if len(swap.Decks) != 2 || swap.Decks[0].Generation != nowGenB || swap.Decks[0].BPM != nil || swap.Decks[0].PitchPercent != nil {
		t.Fatal("previous song's numbers appeared under a different generation")
	}
	f.revision.Add(1)
	epoch := f.read(ctx)
	if len(epoch.Decks) != 2 || epoch.Decks[0].BPM != nil || epoch.Decks[1].BPM != nil || swap.Bound() {
		t.Fatal("previous paired endpoint witnessed the new epoch")
	}
}

func TestTempoNeedsBothActualTimeBoundsAndNoSourceSubstitutes(t *testing.T) {
	now := time.Now()
	deck := mediaTrack{Deck: 1, SourceID: "local:1", Generation: nowGenA, Title: "same metadata"}
	row := nowPlayingRow{
		track: deck, until: now.Add(time.Second),
		clock: nowPlayingTiming{
			until:    now.Add(time.Second),
			seen:     observationWindow{now.Add(-390 * time.Millisecond), now.Add(-370 * time.Millisecond)},
			original: exactClockBPM([]byte("130")), effective: exactClockBPM([]byte("131.299999999")),
		},
		mediaSeen: observationWindow{now.Add(-800 * time.Millisecond), now.Add(-780 * time.Millisecond)},
	}
	prev := tempoWitness{deck.Generation, deck.SourceID, observationWindow{now.Add(-2 * time.Second), now.Add(-time.Second)}}
	if !tempoBefore(row, prev, now) || tempoMatches(row, prev, now) {
		t.Fatal("old companion evidence is not a witness after the clock")
	}
	age := 25.
	deck.AgeMS = &age
	ok := recertifyTempoRows([]nowPlayingRow{row}, []mediaTrack{deck}, now, now.Add(time.Millisecond))
	if len(ok) != 1 || !tempoMatches(ok[0], prev, now.Add(2*time.Millisecond)) {
		t.Fatal("verified same-generation observation failed to straddle clock")
	}
	deck.Generation = nowGenB
	if len(recertifyTempoRows([]nowPlayingRow{row}, []mediaTrack{deck}, now, now.Add(time.Millisecond))) != 0 ||
		len(recertifyTempoRows([]nowPlayingRow{row}, nil, now, now.Add(time.Millisecond))) != 0 {
		t.Fatal("successful second read with swap/unload left old row")
	}
	if v := ratioPitch(row.clock.original, row.clock.effective); v == nil || *v < .999 || *v > 1.001 {
		t.Fatal("report effective signed shift without a rounded transport")
	}
	nan, bad, tooFast := math.NaN(), 0., 1000.
	for _, v := range []*float64{nil, &nan, &bad, &tooFast} {
		origin := 1.
		if ratioPitch(&origin, v) != nil {
			t.Fatal("bad evidence accepted")
		}
	}
	for _, v := range []json.RawMessage{nil, []byte("null"), []byte("NaN"), []byte("1e999"), []byte(`"128"`), []byte("0"), []byte("1001")} {
		if exactClockBPM(v) != nil {
			t.Fatal("invalid/absent numeric source accepted")
		}
	}
	if ratioPitch(nil, row.clock.effective) != nil || ratioPitch(row.clock.original, nil) != nil {
		t.Fatal("missing tempo produced a pitch")
	}
}

func TestTempoOptionalFollowupUsesOneAuthorizedReadAndRejectsALateSwap(t *testing.T) {
	for _, swap := range []bool{false, true} {
		var clockCalls, mediaCalls atomic.Int32
		clock := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Method != "GET" || r.Host != "127.0.0.1:17834" || r.URL.Path != "/status" || r.URL.RawQuery != "" {
				t.Error("unexpected clock fixture request")
				http.NotFound(w, r)
				return
			}
			clockCalls.Add(1)
			decks := []map[string]any{nowClockRow(1, true, func(d map[string]any) {
				d["bpm"], d["currentBpm"] = 128, 132
			})}
			writeNowStatus(w, map[string]any{"deckError": "", "decksAgeMs": 15, "decks": decks})
		}))
		media := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Method != "GET" || r.Host != "127.0.0.1:17846" || r.URL.Path != "/status" ||
				r.URL.RawQuery != "" || r.Header.Get("Authorization") != "" {
				t.Error("unsupported companion request")
				http.NotFound(w, r)
				return
			}
			identity, age := nowGenA, 600
			switch mediaCalls.Add(1) {
			case 2:
				age = 820
			case 3:
				age = 0
				if swap {
					identity = nowGenB
				}
			}
			row := nowMediaRow(1, identity, "Unchanged title", "Artist", false)
			row["ageMs"] = age
			writeNowStatus(w, map[string]any{"deckMediaV1": map[string]any{"decks": []map[string]any{row}}})
		}))
		func() {
			defer clock.Close()
			defer media.Close()
			read := NewNowPlayingSource(clock.Client(), func() (string, string) {
				return clock.URL, "127.0.0.1:17834"
			}, func() (string, string, uint64) {
				return media.URL, "127.0.0.1:17846", 1
			})
			first := read(context.Background())
			if mediaCalls.Load() != 1 || len(first.Decks) != 1 || first.Decks[0].BPM != nil {
				t.Fatal("legacy sampler made an additional read or added tempo")
			}
			next := read(ny27nowplaying.WithDeckTempo(context.Background()))
			if clockCalls.Load() != 2 || mediaCalls.Load() != 3 {
				t.Fatal("optional numeric proof must reuse only one further companion GET")
			}
			if swap {
				if len(next.Decks) != 0 {
					t.Fatal("late positive generation replacement retained old row")
				}
				return
			}
			if len(next.Decks) != 1 || next.Decks[0].BPM == nil || *next.Decks[0].BPM != 132 ||
				next.Decks[0].PitchPercent == nil || *next.Decks[0].PitchPercent != 3.125 {
				t.Fatal("later same-generation companion confirmation failed")
			}
		}()
	}
}
