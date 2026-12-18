package playhistory

import (
	"slices"
	"testing"
	"time"
)

func TestAdjacentFragmentsKeepOnlyIndependentActualDeckPlays(t *testing.T) {
	// Reproduce the reported scale without real track data: current individual
	// fragments of 14s, 13s, 17s, 2s, even <1s, interleaved between two decks.
	ranges := [2][][2]int{
		{{0, 14000}, {17600, 34600}, {35800, 37800}, {39000, 39750}},
		{{0, 13000}, {14750, 27750}, {29100, 46100}, {47400, 49400}},
	}
	ticks := make([]int, 0, 250)
	for i := 0; i <= 50000; i += 750 {
		ticks = append(ticks, i)
	}
	wantUnion := make([]bool, 50_000)
	var wantPlayed [2]int64
	for deck, intervals := range ranges {
		for _, v := range intervals {
			ticks = append(ticks, v[0], v[1])
			wantPlayed[deck] += int64(v[1] - v[0])
			for j := v[0]; j < v[1]; j++ {
				wantUnion[j] = true
			}
		}
	}
	slices.Sort(ticks)
	ticks = slices.Compact(ticks)
	var expectedUnion int64
	for _, marked := range wantUnion {
		if marked {
			expectedUnion++
		}
	}
	k := New()
	var ids [2]string
	for _, when := range ticks {
		var observations []Input
		for deck, intervals := range ranges {
			found := false
			for _, r := range intervals {
				if when >= r[0] && when <= r[1] {
					observations = append(observations, track(deck+1, "ab"[deck:deck+1], when, Playing))
					found = true
					break
				}
			}
			if !found && when%2 == 0 {
				// No "playing" implication for an aged observation even
				// when the first endpoint is still reachable.
				v := track(deck+1, "ab"[deck:deck+1], when-3500, Playing)
				observations = append(observations, v)
			}
		}
		r := frame(k, when, observations...)
		for _, c := range r.Changes {
			i := c.Record.Deck - 1
			if c.Record.Closed {
				t.Fatal("permanent close during telemetry-only interruption", when, c)
			}
			if ids[i] != "" && ids[i] != c.Record.ID {
				t.Fatalf("same deck %d split into a new record at %d", i+1, when)
			}
			ids[i] = c.Record.ID
		}
	}
	r := k.Close()
	if len(r.Changes) != 2 || ids[0] == ids[1] || r.SetPlayedMS != expectedUnion {
		t.Fatalf("wrong record or session cardinality, got %+v; want union %d", r, expectedUnion)
	}
	for _, c := range r.Changes {
		i := c.Record.Deck - 1
		if !c.Record.Closed || c.Record.ID != ids[i] || c.Record.PlayedMS != wantPlayed[i] {
			t.Fatalf("wrong charged time: %+v, want %d", c.Record, wantPlayed[i])
		}
	}
	t.Logf("two rows with %dms and %dms; wall-time union %dms with no gap or overlap charged twice", wantPlayed[0], wantPlayed[1], expectedUnion)
}

func TestBriefUnknownRouteExpiresWithoutMergingDifferentEpoch(t *testing.T) {
	k := New()
	both := func(n int, e uint64) Result {
		return k.Observe(Frame{At: at(n), Epoch: e, Inputs: []Input{track(1, "a", n, Playing), track(2, "b", n, Playing)}})
	}
	both(0, 1)
	base := both(1000, 1)
	for _, n := range []int{1800, 2600} {
		f := k.Observe(Frame{At: at(n), Epoch: 0})
		require(t, len(f.Changes) == 0 && f.SetPlayedMS == 1000, "unknown route never charges the missed interval")
	}
	require(t, len(both(3600, 1).Changes) == 0, "first real sample re-anchors both slots")
	r := both(4500, 1)
	require(t, r.SetPlayedMS == 1900 && len(r.Changes) == 2, "charge only new bracket")
	for i, c := range r.Changes {
		require(t, c.Record.ID == base.Changes[i].Record.ID, "same endpoint did not retain its UUID")
	}
	require(t, len(both(5000, 2).Changes) == 2, "new bound endpoint closes both old plays")
	r = both(6000, 2)
	require(t, len(r.Changes) == 2 && r.Changes[0].Record.ID != base.Changes[0].Record.ID, "different endpoint never merges")
}

func TestBriefStopSamePositionButConfirmedRestartGetsNewID(t *testing.T) {
	k := New()
	input := func(ms int, mode Mode, pos int64) Input {
		a := track(1, "a", ms, mode)
		a.PositionMS = &pos
		return a
	}
	frame(k, 0, input(0, Playing, 60_000))
	first := frame(k, 1000, input(1000, Playing, 61_000)).Changes[0].Record.ID
	old := input(1000, Paused, 61_000)
	frame(k, 2000, old) // contradictory replay of same stamp
	frame(k, 2500, input(2500, Stopped, 61_000))
	frame(k, 3000, input(3000, Playing, 61_010))
	r := frame(k, 3800, input(3800, Playing, 61_810))
	require(t, len(r.Changes) == 1 && r.Changes[0].Record.ID == first && r.SetPlayedMS == 1800, "transient stop is not a new play")
	frame(k, 4500, input(4500, Paused, 61_810))
	frame(k, 5300, input(5300, Paused, 0))
	r = frame(k, 6100, input(6100, Playing, 800))
	require(t, len(r.Changes) == 1 && r.Changes[0].Record.ID == first && r.Changes[0].Record.Closed, "positive return to start closes the play")
	r = frame(k, 6900, input(6900, Playing, 1600))
	require(t, len(r.Changes) == 1 && r.Changes[0].Record.ID != first && r.SetPlayedMS == 2600, "deliberate restart gets a fresh UUID and no paused time")
}

func TestOrderedABARepeatNeverFindsOlderSameTitleRow(t *testing.T) {
	k := New()
	got := map[string]bool{}
	for n, g := range []string{"a", "b", "c", "a"} {
		// Use deliberately identical metadata for all loads, and re-use the
		// first generation after two intervening loads on this same deck.
		t0 := n * 2000
		frame(k, t0, track(1, g, t0, Playing))
		r := frame(k, t0+850, track(1, g, t0+850, Playing))
		require(t, len(r.Changes) == 1 && r.Changes[0].Record.PlayedMS == 850 && !got[r.Changes[0].Record.ID], "later replay was merged by title or old key")
		got[r.Changes[0].Record.ID] = true
	}
	require(t, k.Close().SetPlayedMS == 3400, "switch intervals not credited")
}

func TestReorderedLoadCannotSplitCurrentGenerationAndTitleConflictIsNotCharged(t *testing.T) {
	k := New()
	first := track(1, "a", 0, Playing)
	first.Artist = ""
	frame(k, 0, first)
	first = track(1, "a", 1000, Playing)
	first.Artist = ""
	id := frame(k, 1000, first).Changes[0].Record.ID
	late := track(1, "b", 800, Playing)
	frame(k, 1500, late)
	incorrect := track(1, "a", 1800, Playing)
	incorrect.Title = "Conflicting title"
	frame(k, 1800, incorrect)
	frame(k, 2200, track(1, "a", 2200, Playing))
	r := frame(k, 3000, track(1, "a", 3000, Playing))
	require(t, len(r.Changes) == 1 && r.Changes[0].Record.ID == id && r.Changes[0].Record.Artist == "Artist" &&
		r.Changes[0].Record.PlayedMS == 1800, "untrusted metadata or stale different load must not split or charge playback")
}

func TestContinuityNeverExtendedByAgedReplays(t *testing.T) {
	k := New()
	frame(k, 0, track(1, "a", 0, Playing))
	last := track(1, "a", 1000, Playing)
	id := frame(k, 1000, last).Changes[0].Record.ID
	for n := 2000; n <= 13000; n += 1000 {
		r := frame(k, n, last)
		require(t, len(r.Changes) == 0 && r.SetPlayedMS == 1000, "duplicate polling extended progress")
	}
	r := frame(k, 13000+int(time.Second/time.Millisecond), last)
	require(t, len(r.Changes) == 1 && r.Changes[0].Record.ID == id && r.Changes[0].Record.Closed, "known identity should expire from first genuinely observed interruption")
	frame(k, 15000, track(1, "a", 15000, Playing))
	r = frame(k, 16000, track(1, "a", 16000, Playing))
	require(t, len(r.Changes) == 1 && r.Changes[0].Record.ID != id && r.SetPlayedMS == 2000, "same name after the gap is a new play")
}
