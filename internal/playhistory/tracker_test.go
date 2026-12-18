package playhistory

import (
	"strings"
	"testing"
	"time"
)

var epoch = time.UnixMilli(1730000000000)

func at(ms int) time.Time { return epoch.Add(time.Duration(ms) * time.Millisecond) }
func track(deck int, id string, ms int, m Mode) Input {
	return Input{Deck: deck, Kind: DeckTrack, Mode: m, Generation: strings.Repeat(id, 32), Title: "Same title", Artist: "Artist", Stamp: int64(100 + ms), ObservedAt: at(ms)}
}
func frame(t *Tracker, n int, in ...Input) Result {
	return t.Observe(Frame{At: at(n), Epoch: 1, Inputs: in})
}
func require(t *testing.T, cond bool, label string) {
	t.Helper()
	if !cond {
		t.Fatal(label)
	}
}
func TestConfirmedIntervalsOnly(t *testing.T) {
	k := New()
	require(t, len(frame(k, 0, track(1, "a", 0, Paused)).Changes) == 0, "loaded not played")
	require(t, len(frame(k, 1000, track(1, "a", 1000, Playing)).Changes) == 0, "first positive sample unconfirmed")
	r := frame(k, 1800, track(1, "a", 1800, Playing))
	require(t, len(r.Changes) == 1 && r.SetPlayedMS == 800 && r.Changes[0].Record.PlayedMS == 800, "first confirmed interval")
	// Re-reading old observations cannot extend duration. No offline tail.
	frame(k, 2100, track(1, "a", 1800, Playing))
	r = frame(k, 2400)
	require(t, len(r.Changes) == 0 && r.SetPlayedMS == 800, "missing observation suspends the interval")
	r = frame(k, 13900)
	require(t, len(r.Changes) == 1 && r.Changes[0].Record.Closed && r.Changes[0].Record.LastPlayedMS == at(1800).UnixMilli(), "closed at last measured sample, not at expiry")
	require(t, k.Close().SetPlayedMS == 800, "offline not counted")
}
func TestNoCountAcrossUnobservedGap(t *testing.T) {
	k := New()
	frame(k, 0, track(1, "a", 0, Playing))
	r := frame(k, 1000, track(1, "a", 1000, Playing))
	id := r.Changes[0].Record.ID
	r = frame(k, 30000, track(1, "a", 30000, Playing))
	require(t, len(r.Changes) == 1 && r.Changes[0].Record.Closed && r.SetPlayedMS == 1000, "suspend interval not accumulated")
	r = frame(k, 31000, track(1, "a", 31000, Playing))
	require(t, id != r.Changes[0].Record.ID && r.SetPlayedMS == 2000, "new observation after gap")
}
func TestLoadedPausedResumeAndReplay(t *testing.T) {
	k := New()
	frame(k, 0, track(1, "a", 0, Playing))
	a := track(1, "a", 1000, Playing)
	pos := int64(50000)
	a.PositionMS = &pos
	r := frame(k, 1000, a)
	first := r.Changes[0].Record.ID
	frame(k, 2000, track(1, "a", 2000, Paused))
	frame(k, 3000, track(1, "a", 3000, Paused))
	a = track(1, "a", 4000, Playing)
	a.PositionMS = &pos
	require(t, len(frame(k, 4000, a).Changes) == 0, "resume is not proof that entire pause played")
	r = frame(k, 5000, track(1, "a", 5000, Playing))
	require(t, first == r.Changes[0].Record.ID && r.Changes[0].Record.PlayedMS == 2000, "same load resumed")
	frame(k, 6000, track(1, "a", 6000, Paused))
	b := track(1, "a", 7000, Playing)
	zero := int64(0)
	b.PositionMS = &zero
	r = frame(k, 7000, b)
	require(t, len(r.Changes) == 1 && r.Changes[0].Record.Closed, "deliberate replay closes prior")
	r = frame(k, 8000, track(1, "a", 8000, Playing))
	require(t, first != r.Changes[0].Record.ID && r.SetPlayedMS == 3000, "replay gets a distinct record")
}
func TestLongPauseDistinctPlay(t *testing.T) {
	k := New()
	frame(k, 0, track(1, "a", 0, Playing))
	r := frame(k, 1000, track(1, "a", 1000, Playing))
	first := r.Changes[0].Record.ID
	for i := 2000; i <= 49000; i += 1000 {
		frame(k, i, track(1, "a", i, Paused))
	}
	frame(k, 50000, track(1, "a", 50000, Playing))
	r = frame(k, 51000, track(1, "a", 51000, Playing))
	require(t, len(r.Changes) == 1 && r.Changes[0].Record.ID != first && r.SetPlayedMS == 2000, "long pause does not keep event alive")
}
func TestTwoDecksAndUnionWithDifferingObservationTimes(t *testing.T) {
	k := New()
	frame(k, 800, track(1, "a", 0, Playing), track(2, "b", 800, Playing))
	r := frame(k, 1800, track(1, "a", 1200, Playing), track(2, "b", 1800, Playing))
	require(t, r.SetPlayedMS == 1800 && len(r.Changes) == 2 && r.Changes[0].Record.PlayedMS+r.Changes[1].Record.PlayedMS == 2200, "do not double count overlap")
	r = frame(k, 2800, track(1, "a", 1200, Playing), track(2, "b", 2800, Playing))
	require(t, r.SetPlayedMS == 2800, "duplicate deck sample is harmless")
	r = frame(k, 3800, track(1, "a", 3200, Playing), track(2, "b", 3800, Playing))
	require(t, r.SetPlayedMS == 3800, "late advancing deck overlaps already counted time")
}
func TestSeekWithinPlayDoesNotCreateAReplay(t *testing.T) {
	k := New()
	a := track(1, "a", 0, Playing)
	p := int64(50000)
	a.PositionMS = &p
	frame(k, 0, a)
	b := track(1, "a", 1000, Playing)
	p2 := int64(0)
	b.PositionMS = &p2
	r := frame(k, 1000, b)
	require(t, len(r.Changes) == 1 && r.SetPlayedMS == 1000, "loops and seeks not elapsed time")
}
func TestChangedGenerationSameTitleDoesNotMerge(t *testing.T) {
	k := New()
	frame(k, 0, track(1, "a", 0, Playing))
	r := frame(k, 1000, track(1, "a", 1000, Playing))
	id := r.Changes[0].Record.ID
	r = frame(k, 2000, track(1, "b", 2000, Playing))
	require(t, len(r.Changes) == 1 && r.Changes[0].Record.Closed, "old event closed")
	r = frame(k, 3000, track(1, "b", 3000, Playing))
	require(t, r.Changes[0].Record.ID != id && r.SetPlayedMS == 2000, "ambiguous change interval not counted")
}
func TestExplicitBluetoothNotInferred(t *testing.T) {
	k := New()
	a := track(1, "a", 0, Playing)
	a.Title = ""
	frame(k, 0, a)
	a.Stamp++
	a.ObservedAt = at(1000)
	require(t, len(frame(k, 1000, a).Changes) == 0, "no inference when metadata unavailable")
	b := Input{Deck: 0, Kind: BluetoothInput, Mode: Paused, Stamp: 2, ObservedAt: at(2000), Title: "private title", Artist: "phone name"}
	frame(k, 2000, b)
	b.Mode = Playing
	b.Stamp++
	b.ObservedAt = at(3000)
	frame(k, 3000, b)
	b.Stamp++
	b.ObservedAt = at(4000)
	r := frame(k, 4000, b)
	x := r.Changes[0].Record
	require(t, x.Source == "bluetooth" && x.Title == "" && x.Artist == "" && x.Deck == 0 && r.SetPlayedMS == 1000, "explicit active Bluetooth counted without PII")
	b.Mode = Stopped
	b.Stamp++
	b.ObservedAt = at(4100)
	r = frame(k, 4100, b)
	require(t, r.Changes[0].Record.Closed && r.SetPlayedMS == 1000, "Bluetooth stop not extended")
}
func TestInvalidOrConflictingEvidenceNeverCounts(t *testing.T) {
	for _, fn := range []func(*Input){func(i *Input) { i.Cue = true }, func(i *Input) { i.Muted = true }, func(i *Input) { i.Kind = UnknownSource }, func(i *Input) { i.Mode = Unknown }, func(i *Input) { i.Generation = "bad" }, func(i *Input) { i.Title = "file:///private" }, func(i *Input) { i.Artist = "<name>" }, func(i *Input) { i.Stamp = 0 }, func(i *Input) { i.ObservedAt = at(-4000) }, func(i *Input) { i.ObservedAt = at(9000) }} {
		k := New()
		a := track(1, "a", 0, Playing)
		b := track(1, "a", 1000, Playing)
		fn(&a)
		fn(&b)
		frame(k, 0, a)
		require(t, len(frame(k, 1000, b).Changes) == 0, "bad observation accepted")
	}
	k := New()
	a := track(1, "a", 0, Playing)
	b := track(1, "a", 1000, Playing)
	frame(k, 0, a, a)
	require(t, len(frame(k, 1000, b).Changes) == 0, "duplicate deck invalidates frame for that deck")
}
func TestOfflineAndConnectionEpoch(t *testing.T) {
	k := New()
	frame(k, 0, track(1, "a", 0, Playing))
	r := frame(k, 1000, track(1, "a", 1000, Playing))
	id := r.Changes[0].Record.ID
	r = k.Observe(Frame{At: at(2000), Epoch: 2, Inputs: []Input{track(1, "a", 2000, Playing)}})
	require(t, len(r.Changes) == 1 && r.Changes[0].Record.Closed, "endpoint change closes row")
	r = k.Observe(Frame{At: at(3000), Epoch: 2, Inputs: []Input{track(1, "a", 3000, Playing)}})
	require(t, len(r.Changes) == 1 && r.Changes[0].Record.ID != id, "different bound endpoint never merges")
	r = k.Observe(Frame{At: at(5000), Epoch: 0})
	require(t, len(r.Changes) == 0 && r.SetPlayedMS == 2000, "unknown endpoint suspends rather than closing")
	r = k.Observe(Frame{At: at(15100), Epoch: 0})
	require(t, len(r.Changes) == 1 && r.SetPlayedMS == 2000, "idle interval not counted through expiry")
}
func TestInvalidOrderAndDuplicateStamp(t *testing.T) {
	k := New()
	frame(k, 0, track(1, "a", 0, Playing))
	r := frame(k, 1000, track(1, "a", 1000, Playing))
	require(t, r.SetPlayedMS == 1000, "initial coverage")
	r = frame(k, 900, track(1, "a", 900, Playing))
	require(t, len(r.Changes) == 0 && r.SetPlayedMS == 1000, "late tick ignored")
	bad := track(1, "a", 2000, Paused)
	bad.Stamp = 1100
	r = frame(k, 2000, bad)
	require(t, len(r.Changes) == 0 && r.SetPlayedMS == 1000, "contradictory stationary stamp suspends evidence")
	r = frame(k, 14000)
	require(t, len(r.Changes) == 1 && r.Changes[0].Record.Closed && r.SetPlayedMS == 1000, "contradiction cannot extend record")
}
