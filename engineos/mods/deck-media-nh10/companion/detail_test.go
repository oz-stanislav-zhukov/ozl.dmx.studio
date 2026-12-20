package main

import (
	"bytes"
	"context"
	"encoding/binary"
	"math"
	"net/http"
	"testing"
	"time"

	"ozl.deck-media/nativewave"
)

func TestLibraryDetailOnlyWhenAsked(t *testing.T) {
	s := newStore(nil)
	now := time.Now()
	r := &s.decks[0]
	r.Generation, r.Deck, r.received = "g", 1, now
	r.wave.track = &nativewave.LocalTrack{}
	if code, _ := s.detailAsset(1, "g", now); code != http.StatusNotFound {
		t.Fatal("no proven file must not be analysed", code)
	}
	r.wave.audio.Path = "/x.mp3"
	r.wave.percent = 41.7
	if code, body := s.detailAsset(1, "g", now); code != http.StatusAccepted || string(body) != `{"percent":41}` || r.wave.asked != now {
		t.Fatal(code, string(body))
	}
	if code, _ := s.detailAsset(1, "old", now); code != http.StatusNotFound {
		t.Fatal("another generation", code)
	}
	r.Waveform, r.wave.body, r.wave.detail = true, []byte("overview"), []byte("detail")
	if code, body := s.detailAsset(1, "g", now); code != http.StatusOK || string(body) != "detail" {
		t.Fatal(code)
	}
	if string(s.nativeOverviewAsset(1, "g", now)) != "overview" {
		t.Fatal("the saved overview of a library track stays as it is")
	}
	r.wave.detail, r.wave.streamDone = nil, true
	if code, _ := s.detailAsset(1, "g", now); code != http.StatusUnprocessableEntity {
		t.Fatal(code)
	}
	if name, _ := provenFile(nativewave.AudioFile{Path: "missing.mp3"}); name != "" || decodeActive(context.Background(), r.wave.audio, 2000, func() bool { return true }, func(float64) {}) != nil {
		t.Fatal("a missing file")
	}
}

func TestStreamBandsDurationTolerance(t *testing.T) {
	var pcm bytes.Buffer
	for i := range sampleHz * 2 {
		_ = binary.Write(&pcm, binary.LittleEndian, float32(math.Sin(float64(i)/20)))
	}
	last := 0.0
	run := func(ms, tolerance float64) int {
		return len(streamBands(bytes.NewReader(pcm.Bytes()), ms, tolerance, func() bool { return true }, func(p float64) { last = p }))
	}
	if n := run(2150, 250); n != 215*3 || last <= 0 || last > 100 {
		t.Fatal(n, last)
	}
	if run(1800, 250) != 180*3 || run(2150, 80) != 0 || run(2400, 250) != 0 {
		t.Fatal("tolerance")
	}
}

func TestTrackService(t *testing.T) {
	for ref, want := range map[string]string{
		"streaming://AppleMusic/Track/1": "applemusic", "streaming://TIDAL/Track/1": "tidal", "streaming://Beatport%20LINK/x": "beatportlink",
		"net://id/USB/Music/a.mp3": "library", "/media/USB/a.mp3": "library", "": "", "https://x/y": "", "streaming://": "",
	} {
		if got := trackService(ref); got != want {
			t.Fatal(ref, got)
		}
	}
}
