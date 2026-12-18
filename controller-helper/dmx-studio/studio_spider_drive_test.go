package dmxstudio

import (
	"math"
	"testing"
)

// The build roll follows the deck grid: quarters, then eighths after 8 beats,
// sixteenths after 12, and never faster than spiderDriveGap.
func TestSpiderDriveBuildRollAccelerates(t *testing.T) {
	var s spiderDriveState
	s.cancel()
	const bpm = 128.0
	dt := 1 / frameRate
	flashes := map[int]int{} // beat bucket (4 beats) -> flashes
	prev := math.Inf(1)
	for i := 0; i < int(16*60/bpm*frameRate); i++ {
		beats := float64(i) * dt * bpm / 60
		cue := s.tick(dt, beats, true, false, false, "build")
		if !cue.active {
			t.Fatal("build drive inactive")
		}
		if s.age < prev && s.age == 0 {
			flashes[int(beats/4)]++
		}
		prev = s.age
		if cue.level < 0 || cue.level > 1+1e-9 {
			t.Fatalf("level %v out of range", cue.level)
		}
	}
	t.Logf("flashes per 4 beats: %v", flashes)
	if !(flashes[0] <= 4 && flashes[2] > flashes[0] && flashes[3] > flashes[2]) {
		t.Fatalf("build roll did not accelerate: %v", flashes)
	}
	// 16ths at 128 BPM are 117 ms apart: allowed. The gap caps anything faster.
	if float64(flashes[3]) > 4*60/bpm/spiderDriveGap+1 {
		t.Fatalf("faster than the flash gap: %v", flashes)
	}
}

func TestSpiderDriveDropAndGrooveAndGate(t *testing.T) {
	var s spiderDriveState
	s.cancel()
	dt := 1 / frameRate
	// Drop: hard on/off, never an in-between level.
	cue := s.tick(dt, 0, true, true, true, "drop")
	if cue.mask != 0xFF || cue.level != 1 {
		t.Fatalf("downbeat attack: %+v", cue)
	}
	for i := 0; i < 3; i++ {
		cue = s.tick(dt, .05*float64(i+1), true, false, false, "drop")
	}
	if cue.level > .2 {
		t.Fatalf("drop flash did not cut nearly dark: %v", cue.level)
	}
	a := s.tick(dt, .3, true, true, false, "drop")
	for i := 0; i < 4; i++ {
		s.tick(dt, .35, true, false, false, "drop")
	}
	b := s.tick(dt, .45, true, true, false, "drop")
	if a.mask == b.mask || a.mask|b.mask != 0xFF {
		t.Fatalf("halves did not alternate: %02x %02x", a.mask, b.mask)
	}
	if b.led(0) == b.led(1) {
		t.Fatal("half mask not applied per LED")
	}
	// Drop: no kick for 1.5 beats -> the grid fills in at a lower peak.
	for i := 0; i < 4; i++ {
		s.tick(dt, .7, true, false, false, "drop")
	}
	if c := s.tick(dt, 2.01, true, false, false, "drop"); c.level != spiderDrivePeakWeak {
		t.Fatalf("grid fill-in missing: %+v", c)
	}
	// A beat without a kick right after a flash does not fire.
	for i := 0; i < 4; i++ {
		s.tick(dt, 2.1, true, false, false, "drop")
	}
	if c := s.tick(dt, 3.01, true, false, false, "drop"); c.level > .2 {
		t.Fatalf("grid fired over the kicks: %+v", c)
	}
	// Soft parts and plain groove: no strobe, the smooth score stays.
	for _, sec := range []string{"soft", "groove"} {
		if g := s.tick(dt, 4, true, true, true, sec); g.active {
			t.Fatalf("strobe ran in %s", sec)
		}
	}
	// Gate off or break: nothing, and the state is cleared.
	if c := s.tick(dt, 2, false, true, true, "drop"); c.active {
		t.Fatal("drive ran without its opt-in gate")
	}
	if c := s.tick(dt, 2, true, true, true, "break"); c.active {
		t.Fatal("drive ran in a break")
	}
}

// A breakdown that only dips (no silence) followed by a return of energy
// with an attack reaches "drop".
func TestShowDirectorDropAfterBreakdownWithoutSilence(t *testing.T) {
	var d showDirector
	const bpm = 128.0
	dt := 1 / frameRate
	stages := map[string]bool{}
	sec := 0.0
	run := func(seconds, level, hitEvery float64) {
		for end := sec + seconds; sec < end; sec += dt {
			beats := sec * bpm / 60
			hit := 0.0
			if hitEvery > 0 && math.Mod(beats, hitEvery) < dt*bpm/60 {
				hit = 1
			}
			out := d.update(directorInput{Beats: beats, Seconds: sec, BPM: bpm, Level: level, Hit: hit, Fresh: true, Playing: true})
			stages[out.Stage] = true
		}
	}
	run(20, .7, 1)  // groove
	run(8, .3, 0)   // breakdown: quieter, never silent (> .05)
	run(10, .85, 1) // energy returns with kicks
	if !stages["drop"] {
		t.Fatalf("no drop after a non-silent breakdown: %v", stages)
	}
}

// Final 512-byte frames with the owner's live opt-in (showLEDStrobe on)
// versus off: motors, Spider strobe/macro channels, BEKBOES optics and
// every unpatched slot are byte-identical; Spider LEDs A005..A012 get beat
// hits; nothing lights up from stale audio.
func TestSpiderDriveFinalFrames(t *testing.T) {
	off, on := renderFrameTraceLED(t, false), renderFrameTraceLED(t, true)
	if len(off) != len(on) {
		t.Fatal("trace length differs")
	}
	// 1-based addresses the LED opt-in may change: Spider master A003 and
	// LEDs A005..A012 (punch + drive), BEK dimmer/RGBW A022, A024..A027.
	may := map[int]bool{3: true, 22: true, 24: true, 25: true, 26: true, 27: true}
	for a := 5; a <= 12; a++ {
		may[a] = true
	}
	hits := 0
	for i := range on {
		sec := float64(i+1) / frameRate
		for j := range on[i] {
			if on[i][j] != off[i][j] && !may[j+1] {
				t.Fatalf("A%03d changed %d→%d at %.2fs", j+1, off[i][j], on[i][j], sec)
			}
		}
		if i > 0 && int(on[i][4])-int(on[i-1][4]) > 80 {
			hits++
			// The first fresh frame after the gap may already carry a real hit.
			if sec >= staleFrom && sec < staleTo {
				t.Fatalf("Spider LED hit on stale audio at %.2fs", sec)
			}
		}
	}
	t.Logf("A005 beat hits in 60 s: %d", hits)
	if hits < 4 { // drive runs only in build/drop now
		t.Fatalf("Spider LED drive too weak: %d hits", hits)
	}
}
