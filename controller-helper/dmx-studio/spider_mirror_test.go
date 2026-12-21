package dmxstudio

import "testing"

func TestMirrorSpiderSwapsLegsAndTurnsMotors(t *testing.T) {
	src := map[string]int{"pan": 40, "tilt": 200, "intensity": 255}
	for i, v := range []int{1, 2, 3, 4, 5, 6, 7, 8} {
		src["led"+string(rune('1'+i))] = v
	}
	plain := mirrorSpider(map[string]any{"profile": spiderShowProfile}, src)
	if plain["pan"] != 40 {
		t.Fatal("a Spider without mirror must stay as it is")
	}
	got := mirrorSpider(map[string]any{"profile": spiderShowProfile, "mirror": true}, src)
	if got["pan"] != 215 || got["tilt"] != 55 || got["intensity"] != 255 {
		t.Fatalf("motors: %v", got)
	}
	if got["led1"] != 1 || got["led4"] != 4 || got["led8"] != 8 {
		t.Fatalf("leds: %v", got)
	}
	if bek := mirrorSpider(map[string]any{"profile": "BEKBOES DW-8BLL 18CH", "mirror": true}, src); bek["pan"] != 40 {
		t.Fatal("only Spiders mirror")
	}
}

func TestSyncFollowerRepeatsLeaderMirrored(t *testing.T) {
	f := &Feature{customProfiles: map[string][]profileChannel{spiderShowProfile: {
		{Source: "pan", Max: 255}, {Source: "tilt", Max: 255}, {Source: "intensity", Max: 255}, {Source: "zero", Max: 255},
		{Source: "led1", Max: 255}, {Source: "led2", Max: 255}, {Source: "led3", Max: 255}, {Source: "led4", Max: 255},
		{Source: "led5", Max: 255}, {Source: "led6", Max: 255}, {Source: "led7", Max: 255}, {Source: "led8", Max: 255},
		{Source: "zero", Max: 255}, {Source: "zero", Max: 255}, {Source: "zero", Max: 255}}}}
	frame := make([]byte, 512)
	copy(frame, []byte{210, 52, 255, 0, 1, 2, 3, 4, 5, 6, 7, 8})
	patch := []map[string]any{
		{"profile": spiderShowProfile, "universe": 1.0, "address": 1.0},
		{"profile": spiderShowProfile, "universe": 1.0, "address": 34.0, "syncWith": "1:1", "mirror": true},
	}
	f.syncFollowers(patch, map[int][]byte{1: frame})
	got := frame[33:45]
	want := []byte{45, 203, 255, 0, 1, 2, 3, 4, 5, 6, 7, 8}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("follower %v, want %v", got, want)
		}
	}
}

func TestStrobeFiresOnItsOwnBassHit(t *testing.T) {
	f := &Feature{Running: true, perf: newShowEngine()}
	c := map[string]any{"showStrobe": true, "showStrobeSpeed": 220.0, "intensity": 255.0}
	fx := map[string]any{"profile": strobeProfile}
	fr := &showFrame{music: true, fresh: true, director: directorOutput{Stage: "drop"}}
	fr.bass = .3
	f.strobeFrame(fr, c, 10)
	if got := f.strobeValues(fr, c, fx, map[string]int{"intensity": 255})["intensity"]; got != 8 {
		t.Fatalf("below the threshold the strobe only glows, got %d", got)
	}
	fr.bass = .6
	f.strobeFrame(fr, c, 10.05)
	got := f.strobeValues(fr, c, fx, map[string]int{})
	if got["intensity"] != 128 || got["strobe"] != 220 {
		t.Fatalf("a hit fires the burst, got %v", got)
	}
	f.strobeFrame(fr, c, 10.5)
	if got := f.strobeValues(fr, c, fx, map[string]int{})["strobe"]; got != 0 {
		t.Fatalf("the burst ends, got %d", got)
	}
}

func TestStrobeColourIsSaturated(t *testing.T) {
	f := &Feature{perf: newShowEngine()}
	fr := &showFrame{music: true}
	got := f.strobeValues(fr, map[string]any{}, map[string]any{"profile": strobeProfile}, map[string]int{"red": 254, "green": 90, "blue": 120})
	if got["red"] != 254 || got["green"] != 0 || got["blue"] != 46 {
		t.Fatalf("pink must stay pink, not pastel, got %v", got)
	}
}
