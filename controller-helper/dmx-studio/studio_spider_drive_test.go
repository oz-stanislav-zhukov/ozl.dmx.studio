package dmxstudio

import (
	"math"
	"testing"
)

func TestDriveOnlyUsesLiveAttacks(t *testing.T) {
	for _, section := range []string{"build", "drop"} {
		var s spiderDriveState
		for i := 0; i < 500; i++ {
			r := liveResponse{attack: i == 30 || i == 31 || i == 210, mask: 0x63}
			cue := s.tick(1/frameRate, true, section, r)
			if !cue.active || cue.level > 1 || cue.level < 0 {
				t.Fatal(section, i, cue)
			}
			if (s.age == 0) != (i == 30 || i == 210) {
				t.Fatal("invented or missed attack", section, i)
			}
			if s.age == 0 && (cue.led(0) <= cue.led(2) || cue.mask != r.mask) {
				t.Fatal("lost live mask")
			}
			if section == "drop" && i > 35 && i < 210 && cue.led(0) > .05 {
				t.Fatal("pulse in a gap")
			}
		}
		if s.tick(.03, false, section, liveResponse{attack: true}).active {
			t.Fatal("unarmed")
		}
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

func TestStudioBassOverridesSoftOverview(t *testing.T) {
	var d showDirector
	var drive spiderDriveState
	var look phraseLook
	const bpm = 128.
	flashes, laser, maxLaser := 0, 0, 0
	for i := 0; i < 240; i++ {
		now := float64(i) / frameRate
		beats := now * bpm / 60
		bass, hit := .56, 0.
		if beats < 12 && math.Mod(beats, 1) < .12 {
			hit = 1
		}
		if beats >= 12 {
			bass = .15
		}
		out := d.update(directorInput{EnergeticStudio: true, SoftOverview: true, Level: .66, Bass: bass, Mid: .61, Hit: hit, Seconds: now, Beats: beats, BPM: bpm, Fresh: true, Playing: true})
		if out.LaserGate {
			laser++
			maxLaser = max(maxLaser, laser)
		} else {
			laser = 0
		}
		fr := showFrame{studio: true, fresh: true, energy: .66, bass: bass, mid: .61, trackRank: .25, cue: scoreCue{section: out.Stage, advance: bpm / 60 / frameRate}, dt: 1 / frameRate}
		if out.BassRun {
			fr.trackRank = -1
		}
		fr.look = look.tick(&fr, beats)
		cue := drive.tick(fr.dt, true, fr.driveSection(), liveResponse{attack: out.Kick, mask: 255})
		if beats > 2.15 && beats < 12 {
			if !cue.active || fr.look.soft || out.Stage != "drop" {
				t.Fatal("bass lost at", beats)
			}
			if cue.level == 1 {
				flashes++
			}
		}
		if beats > 13 && (cue.active || out.LaserGate || !fr.look.soft) {
			t.Fatal("vocal effects", beats)
		}
	}
	t.Log("peak frames", flashes, "longest laser pulse", maxLaser)
	if flashes < 21 || maxLaser < 12 || maxLaser > 16 {
		t.Fail()
	}
}

func TestSpiderLegFigures(t *testing.T) {
	for n, row := range spiderFigures {
		var s spiderDriveState
		s.cancel()
		for i, want := range row {
			r := liveResponse{ready: true, attack: true, event: uint64(n)}
			for j := 0; j < 6; j++ {
				cue := s.tick(1/frameRate, true, "drop", r)
				if j == 0 && cue.mask != want {
					t.Fatalf("figure %d step %d: %08b", n, i, cue.mask)
				}
				for k := 0; k < 8; k++ {
					value := int(math.Round(cue.led(k) * 255))
					if want&(1<<k) == 0 && value != 0 || j == 0 && want&(1<<k) != 0 && (value < 50 || value > 255) {
						t.Fatalf("figure %d LED %d: %d", n, k, value)
					}
				}
				r.attack = false
			}
		}
	}
}

func TestSpiderMirrorsOnlySecondLegAccents(t *testing.T) {
	fr := showFrame{fresh: true, style: "energetic", studio: true, cue: scoreCue{section: "drop"}}
	fr.spiderDrive = spiderDriveCue{active: true, level: 1}
	c := map[string]any{"studioAuto": true, "showAccent": 1., "intensity": 255.}
	out := map[string]int{}
	for i := 0; i < 4; i++ {
		fr.spiderDrive.brightness = [8]byte{}
		fr.spiderDrive.brightness[i] = 173
		fr.spiderDrive.brightness[i+4] = 231
		fr.scoreLight(c, out, scoreSpider, 0, true)
		for j, key := range scoreLedKeys {
			want := 0
			if j == i {
				want = 173
			}
			if j == 7-i {
				want = 231
			}
			if out[key] != want {
				t.Fatalf("pair %d %s got %d want %d", i, key, out[key], want)
			}
		}
	}
}
