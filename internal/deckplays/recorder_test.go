package deckplays

import (
	"strings"
	"testing"
	"time"

	"ozl.dmx.studio/internal/playhistory"
)

// deck plays one title for a while, sampled every second.
func deck(r *Recorder, at time.Time, title, generation string, seconds int) time.Time {
	for i := 0; i < seconds; i++ {
		at = at.Add(time.Second)
		pos := int64(i) * 1000
		r.sample(playhistory.Frame{At: at, Epoch: 1, Inputs: []playhistory.Input{{Deck: 1, Kind: playhistory.DeckTrack, Mode: playhistory.Playing,
			Generation: strings.Repeat(generation, 32), Title: title, Artist: "A", ObservedAt: at, Stamp: at.UnixMilli(), PositionMS: &pos}}})
	}
	return at
}

func TestPlaysAreReadOnceAndGrow(t *testing.T) {
	r, at := New(), time.Now()
	deck(r, at, "Nobody asked", "a", 60)
	if rows, _ := r.Read(true, 0, at); len(rows) != 0 {
		t.Fatal("recorded without being asked", rows)
	}
	at = deck(r, at, "Cue", "b", 10)
	at = deck(r, at, "One", "c", 40)
	rows, cursor := r.Read(true, 0, at)
	if len(rows) != 1 || rows[0].Title != "One" || rows[0].PlayedMS < 30000 || rows[0].Closed || rows[0].SetMS < rows[0].PlayedMS {
		t.Fatal(rows)
	}
	if again, _ := r.Read(true, cursor, at); len(again) != 0 {
		t.Fatal("unchanged rows repeat", again)
	}
	at = deck(r, at, "C:/music/secret.mp3", "d", 5)
	at = deck(r, at, "Two", "e", 40)
	next, _ := r.Read(true, cursor, at)
	if len(next) != 2 || next[0].ID != rows[0].ID || !next[0].Closed || next[1].Title != "Two" || next[1].Set != rows[0].Set {
		t.Fatal(next)
	}
	at = deck(r, at.Add(30*time.Minute), "Three", "f", 40)
	for _, row := range first(r.Read(true, cursor, at)) {
		if row.Title == "Three" && row.Set == rows[0].Set {
			t.Fatal("a long pause must start a new set")
		}
	}
	if r.active(at.Add(time.Hour)) {
		t.Fatal("keeps sampling for nobody")
	}
	if rows, _ := r.Read(false, 0, at); len(rows) != 0 || r.active(at) {
		t.Fatal("off must forget")
	}
}

func TestLiveDoesNotWait(t *testing.T) {
	r, at := New(), time.Now()
	told := 0
	r.Changed = func() { told++ }
	if len(r.Live(true, at)) != 0 {
		t.Fatal("nothing plays yet")
	}
	at = deck(r, at, "One", "a", 3)
	if told != 1 {
		t.Fatal("one start, one message", told)
	}
	if live := r.Live(true, at); len(live) != 1 || live[0] != (Track{"One", "A"}) {
		t.Fatal(live)
	}
	if len(r.Live(false, at)) != 0 || len(r.Live(true, at.Add(time.Minute))) != 0 {
		t.Fatal("off or a lost console must not look live")
	}
	r.sample(playhistory.Frame{At: at, Epoch: 1, Inputs: []playhistory.Input{{Deck: 1, Kind: playhistory.DeckTrack, Mode: playhistory.Paused, Title: "One"}}})
	if len(r.Live(true, at)) != 0 {
		t.Fatal("paused is not live", told)
	}
}

func first(rows []Play, _ int64) []Play { return rows }
