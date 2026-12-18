package dmxstudio

import (
	"bytes"
	"math"
	"testing"
	"time"
)

func scoredFeature(t *testing.T) *Feature {
	t.Helper()
	f := showFeature(t)
	f.Config["showStyle"], f.Config["showProgram"], f.Config["musicMode"] = "balanced", "music", "hybrid"
	f.Config["intensity"], f.Config["white"], f.Config["showAccent"] = 200.0, 100.0, .8
	return f
}

func scoreSample(level, bass, hit float64) audioSnapshot {
	return audioSnapshot{Enabled: true, Available: true, State: "listening", Level: level, Bass: bass, Mid: level, High: level * .5, Response: level, Hit: hit}
}

func scoreRender(f *Feature, i int, s audioSnapshot) []byte {
	f.audio.publish(s, time.Now(), f.audio.generation)
	return f.Render(float64(i) / frameRate)[1]
}

func TestScoreMusicPulseSlotChaseAndWarmRGB(t *testing.T) {
	f := scoredFeature(t)
	var atPeak, atTail int
	var first, opposite []byte
	for i := 0; i <= 360; i++ {
		hit := 0.
		if i%15 == 0 {
			hit = 1
		}
		frame := scoreRender(f, i, scoreSample(.7, .34, hit))
		for _, off := range spiProtected {
			if frame[spiBase+off] != 0 {
				t.Fatalf("protected Spider CH%d at frame %d", off+1, i)
			}
		}
		for _, off := range bekProtected {
			if frame[bekBase+off] != 0 {
				t.Fatalf("protected BEK CH%d at frame %d", off+1, i)
			}
		}
		switch i {
		case 112: // after the eighth audible kick, slot 1 leads
			first = append([]byte(nil), frame[4:12]...)
		case 122: // ~0.13 beat after downbeat
			atPeak = int(frame[2])
		case 133: // the same beat's tail, constant input level
			atTail = int(frame[2])
		case 172: // four real kicks later, the chase has crossed the bank
			opposite = append([]byte(nil), frame[4:12]...)
		}
		if frame[2] == 0 || frame[2] > 200 || frame[bekBase+11] > 100 {
			t.Fatalf("music master level or white cap escaped at %d", i)
		}
	}
	if atPeak-atTail < 9 || atPeak-atTail > 35 {
		t.Fatalf("expected a visible, restrained master lift, %d vs %d", atPeak, atTail)
	}
	if int(first[0])-int(first[4]) < 60 || int(opposite[4])-int(opposite[0]) < 60 {
		t.Fatalf("Spider chase did not travel: %v -> %v", first, opposite)
	}
	fr := showFrame{fresh: true, cue: scoreCue{section: "drop", tone: toneBlue, previousTone: toneBlue}, style: "energetic", white: 100}
	out := map[string]int{}
	fr.scoreLight(f.Config, out, scoreHead, 0, false)
	coldRed, coldBlue := out["red"], out["blue"]
	fr.cue.gold = 1
	fr.scoreLight(f.Config, out, scoreHead, 0, false)
	if out["red"] < coldRed+80 || out["green"] < 150 || out["blue"] > coldBlue-50 || out["yellowStrobe"] != 0 {
		t.Fatalf("the warm answer must come from RGB, not the strobe: %v", out)
	}
	f.Config["red"], f.Config["green"], f.Config["blue"], f.Config["white"] = 10.0, 18.0, 12.0, 0.0
	fr.white, fr.cue.pulse = 0, 1
	fr.scoreLight(f.Config, out, scoreHead, 0, false)
	if out["red"] > 10 || out["green"] > 18 || out["blue"] > 12 || out["white"] != 0 {
		t.Fatalf("fixture colour caps ignored: %v", out)
	}
}

func TestScoreMotorsBreatheThenSettleAndHold(t *testing.T) {
	a, b := scoredFeature(t), scoredFeature(t)
	var settled []byte
	pp, pt := map[byte]bool{}, map[byte]bool{}
	for i := 0; i < 720; i++ {
		level, bass := .72, .65
		if i >= 420 { // pads remain audible, but kick and low end disappear
			level, bass = .32, .055
		}
		hit := 0.0
		if i < 420 && i%15 == 0 {
			hit = 1
		}
		x := scoreRender(a, i, scoreSample(level, bass, 0))
		y := scoreRender(b, i, scoreSample(level, bass, hit))
		motors := func(f []byte) []byte { return []byte{f[0], f[1], f[15], f[16], f[19], f[20]} }
		// 2026-12-19: manual music now answers real kicks with the same fixed
		// poses as Studio (whole pose jumps, never hit-scaled amplitude).
		if y[15] > 235 || y[19] > 127 || y[20] > 127 {
			t.Fatalf("pose left its rails at %d: %v", i, motors(y))
		}
		if i < 420 {
			pp[y[15]], pt[y[16]] = true, true
		}
		if x[15] > 235 {
			t.Fatalf("BEK cap exceeded at %d", i)
		}
		if i == 530 {
			settled = motors(x)
		}
		if i >= 530 && (!bytes.Equal(settled, motors(x)) || a.perf.directorState.Stage != "break" || x[2] == 0) {
			t.Fatalf("audible break must settle in place but retain its soft look at %d", i)
		}
	}
	// 2026-12-19: manual music mode uses the same fixed BEK poses as Studio
	// (one channel per >= 8-beat cue), so the body must change pose here.
	if len(pp)+len(pt) < 3 {
		t.Fatalf("BEK head never changed pose: %d/%d", len(pp), len(pt))
	}
}

func TestScoreInvalidAndPauseDarkHoldWithArmedSettings(t *testing.T) {
	for _, tc := range []string{"paused", "stale", "invalid level", "invalid band", "silent", "unavailable"} {
		t.Run(tc, func(t *testing.T) {
			f := scoredFeature(t)
			// Render in memory only; no Routes, Start, or output loop.
			f.Running = true
			f.Config["showLasers"], f.Config["showLEDStrobe"], f.Config["showYellowStrobe"], f.Config["showYellowSpeed"] = true, true, true, 84.0
			var prev []byte
			for i := 0; i < 90; i++ {
				prev = scoreRender(f, i, scoreSample(.8, .6, .7))
			}
			s, at := scoreSample(.8, .6, 1), time.Now()
			switch tc {
			case "paused":
				f.clock.deck, f.clock.playing, f.clock.bpm, f.clock.updated = 1, false, 120, 3
			case "stale":
				at = at.Add(-time.Second)
			case "invalid level":
				s.Level = math.NaN()
			case "invalid band":
				s.Mid = math.Inf(1)
			case "silent":
				s.State = "silent" // DSP envelope has not yet decayed
			case "unavailable":
				s.Available = false
			}
			f.audio.publish(s, at, f.audio.generation)
			got := f.Render(3)[1]
			for i, v := range got {
				switch i {
				case 0, 1, 15, 16, 19, 20:
					if v != prev[i] {
						t.Fatalf("axis %d moved on %s", i+1, tc)
					}
				default:
					if v != 0 {
						t.Fatalf("channel %d lit on %s (%d)", i+1, tc, v)
					}
				}
			}
		})
	}
}

func TestScoreParkedAndSpeedLimitsAtDanceTempos(t *testing.T) {
	for _, bpm := range []float64{125, 145, 174} {
		f := scoredFeature(t)
		f.Config["bpm"], f.Config["showStyle"] = bpm, "energetic"
		patch, _ := objects(f.Config["patch"])
		previous := [4]float64{}
		for i := 0; i < 900; i++ {
			frame := scoreRender(f, i, scoreSample(.72, .63, 0))
			p := f.perf.pos[[2]int{1, 16}]
			velocities := [4]float64{p.panV / 256, p.tiltV / 256, p.panelPanV, p.panelTiltV}
			for axis, v := range velocities {
				limit := [4]float64{32, 32, 20, 20}[axis]
				if math.Abs(v) > limit+1e-6 || math.Abs(v-previous[axis]) > limit*3/frameRate+1e-6 {
					t.Fatalf("BPM %.0f axis %d frame %d velocity %.5f -> %.5f, limit %.2f/s", bpm, axis, i, previous[axis], v, limit)
				}
			}
			previous = velocities
			if frame[15] > 235 {
				t.Fatalf("BPM %.0f exceeded pan cap", bpm)
			}
		}
		delete(patch[1], "motionEnabled")
		patch[1]["parkPan"], patch[1]["parkTilt"], patch[1]["parkPanelPan"], patch[1]["parkPanelTilt"] = 133., 135., 123., 121.
		for i := 900; i < 960; i++ {
			got := scoreRender(f, i, scoreSample(.75, .67, .8))
			if got[15] != 133 || got[16] != 135 || got[19] != 123 || got[20] != 121 {
				t.Fatalf("BPM %.0f omitted motion opt-in failed to park: %v", bpm, got[15:21])
			}
		}
	}
}

func TestScoreAudioModeUsesObservedHitNotSyntheticClock(t *testing.T) {
	f := scoredFeature(t)
	f.Config["musicMode"] = "audio"
	var tail, downbeat, onset int
	for i := 0; i <= 67; i++ {
		hit := 0.
		if i == 65 {
			hit = 1
		}
		frame := scoreRender(f, i, scoreSample(.67, .56, hit))
		switch i {
		case 58:
			tail = int(frame[2])
		case 62:
			downbeat = int(frame[2])
		case 67:
			onset = int(frame[2])
		}
	}
	if tail != downbeat || onset < downbeat+10 {
		t.Fatalf("audio-only added a synthetic beat or ignored hit: %d %d %d", tail, downbeat, onset)
	}
}

func TestScoreMirroredPairAndCueContinuity(t *testing.T) {
	fr := showFrame{cue: scoreCue{previousScene: 0, scene: 1, shapeMix: 1}, cycle: .311}
	for _, family := range []int{scoreSpider, scoreHead} {
		a, b := fr.scoredPose(family, 0), fr.scoredPose(family, 1)
		if a.pan != -b.pan || a.tilt != -b.tilt || a.panelPan != -b.panelPan || a.panelTilt != -b.panelTilt {
			t.Fatalf("group not mirrored: %v %v", a, b)
		}
		next := fr
		next.cue.previousScene, next.cue.scene, next.cue.shapeMix = 1, 2, 0
		n := next.scoredPose(family, 0)
		if math.Abs(n.pan-a.pan)+math.Abs(n.tilt-a.tilt)+math.Abs(n.panelPan-a.panelPan)+math.Abs(n.panelTilt-a.panelTilt) > .001 {
			t.Fatalf("targets jumped at a musical transition: %v to %v", a, n)
		}
	}
}
