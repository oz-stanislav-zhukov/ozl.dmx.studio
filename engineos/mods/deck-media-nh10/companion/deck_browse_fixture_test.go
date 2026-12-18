package main

import (
	"bytes"
	"encoding/json"
	"image/color"
	"os"
	"testing"
	"time"
)

func TestResidentBrowseActualCompanionWithExtractedFrames(t *testing.T) {
	file, err := os.ReadFile(os.Getenv("BROWSE_FRAMES"))
	if err != nil {
		t.Fatal(err)
	}
	var captured []struct {
		Who   string
		Frame json.RawMessage
		T     int64
	}
	if err = json.Unmarshal(file, &captured); err != nil || len(captured) != 20 {
		t.Fatal(err, len(captured))
	}
	covers := map[string][]byte{
		"file:///media/usb/alpha.mp3": testCover(t, color.RGBA{203, 17, 4, 255}),
		"file:///media/usb/beta.mp3":  testCover(t, color.RGBA{21, 197, 9, 255}),
		"file:///media/usb/gamma.mp3": testCover(t, color.RGBA{12, 18, 205, 255}),
	}
	s := newStore(func(ref string) []byte { return covers[ref] })
	var saved [2]string
	var gamma string
	for i, r := range captured {
		var v sample
		decoder := json.NewDecoder(bytes.NewReader(r.Frame))
		decoder.DisallowUnknownFields()
		if err = decoder.Decode(&v); err != nil || r.Who != "product" {
			t.Fatal(err, r.Who)
		}
		now := time.UnixMilli(v.ObservedAt)
		ack, e := s.ingest(v, now)
		if e != nil {
			t.Fatal("new QML rejected by unchanged 0.2.5 helper", e)
		}
		select {
		case job := <-s.jobs:
			s.load(job, func() time.Time { return now })
		default:
		}
		if i%2 == 0 {
			continue
		}
		state := s.status(now)
		switch {
		case r.T == 850:
			if len(state) != 2 || state[0].Artwork || state[1].Artwork {
				t.Fatal("unstable initial identity", state)
			}
			saved[0], saved[1] = state[0].Generation, state[1].Generation
		case r.T <= 5100:
			if len(state) != 2 || state[0].Generation != saved[0] || state[1].Generation != saved[1] ||
				state[0].Title != "Alpha" || state[1].Title != "Beta" || state[0].Key != "5A" || state[1].Key != "9B" ||
				string(state[0].DeckColor) != "#2A81FA" || string(state[1].DeckColor) != "#33B31A" ||
				!bytes.Equal(s.image(1, saved[0], now), covers["file:///media/usb/alpha.mp3"]) ||
				!bytes.Equal(s.image(2, saved[1], now), covers["file:///media/usb/beta.mp3"]) {
				t.Fatal("both decks must retain own live title, key, color and cover throughout Library", state)
			}
			if r.T == 5100 && (len(s.status(now.Add(freshFor))) != 0 || s.image(1, saved[0], now.Add(freshFor)) != nil) {
				t.Fatal("old media survived original freshness window")
			}
		case r.T == 5950:
			if len(state) != 1 || state[0].Deck != 2 || state[0].Generation != saved[1] || s.image(1, saved[0], now) != nil {
				t.Fatal("loading did not clear only deck A", state)
			}
		case r.T == 6800:
			if len(state) != 2 || state[0].Title != "Gamma" || state[0].Key != "2A" || state[0].Artwork ||
				state[0].Generation == saved[0] || ack["generation"] != saved[1] {
				t.Fatal("wrong replacement identity", state)
			}
			gamma = state[0].Generation
		case r.T == 7650:
			if len(state) != 2 || !bytes.Equal(s.image(1, gamma, now), covers["file:///media/usb/gamma.mp3"]) ||
				s.image(1, saved[0], now) != nil || state[1].Generation != saved[1] {
				t.Fatal("stale or crossed cover", state)
			}
		case r.T == 8500:
			if len(state) != 0 || s.image(1, gamma, now) != nil || s.image(2, saved[1], now) != nil {
				t.Fatal("privacy did not clear both", state)
			}
		}
	}
}
