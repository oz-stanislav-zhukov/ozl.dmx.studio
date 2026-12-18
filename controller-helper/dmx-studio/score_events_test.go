package dmxstudio

import (
	"bytes"
	"math"
	"testing"
)

func TestMusicChangeTracksEvidenceNotPhraseTimer(t *testing.T) {
	f := scoredFeature(t)
	f.Config["showPhraseBeats"] = 4.
	f.Config["bpm"] = 128.
	f.Config["showStyle"] = "energetic"
	var fixed []byte
	var scene int
	for i := 0; i < 761; i++ {
		s := scoreSample(.64, .63, 0)
		s.High = .21
		if i >= 731 { // off the manual deck's bar grid
			s.Level, s.Bass, s.High = .82, .27, .77
			if i == 731 {
				s.Hit = 1
			}
		}
		frame := scoreRender(f, i, s)
		color := frame[bekBase+8 : bekBase+11]
		spider := frame[4:12]
		if i == 1 {
			fixed = append(append([]byte(nil), color...), spider...)
			scene = f.perf.score.scene
		}
		if i > 1 && i < 731 && (!bytes.Equal(fixed[:3], color) || !bytes.Equal(fixed[3:], spider) || scene != f.perf.score.scene) {
			t.Fatalf("clock-alone cue at frame %d, actual %v %v", i, color, spider)
		}
		if color[0] != 0 && color[1] != 0 && color[2] != 0 {
			t.Fatalf("three-primary wash at %d: %v", i, color)
		}
		if i >= 753 && (color[1] < 190 || color[0] > 3 || color[2] > 3 || bytes.Equal(spider, fixed[3:])) {
			t.Fatalf("spectral switch/attack not heard: %v - %v", color, spider)
		}
	}
	if f.perf.score.scene == scene {
		t.Fatal("tone changed but the corresponding motor figure did not follow")
	}
}

func TestMusicQuietToDropEveryDanceTempo(t *testing.T) {
	for _, bpm := range []float64{105, 132, 155, 174} {
		f := scoredFeature(t)
		f.Config["bpm"], f.Config["showStyle"] = bpm, "energetic"
		var breakMaster, maxDrop, protectMax int
		beatFrames := frameRate * 60 / bpm
		for i := 0; i < int(18*beatFrames); i++ {
			beat := float64(i) / beatFrames
			a := scoreSample(.60, .58, 0)
			switch {
			case beat < 3:
				a = scoreSample(.31, .03, 0)
			case beat < 6:
				a = scoreSample(0, 0, 0)
				a.State = "silent"
			default:
				a = scoreSample(.83, .75, 0)
				if beat-math.Floor(beat) < 1.4/beatFrames {
					a.Hit = 1
				}
			}
			frame := scoreRender(f, i, a)
			if beat < 3 {
				breakMaster = max(breakMaster, int(frame[2]))
			}
			if beat >= 6 && beat < 10 {
				maxDrop = max(maxDrop, int(frame[2]))
			}
			for _, off := range bekProtected {
				protectMax = max(protectMax, int(frame[bekBase+off]))
			}
		}
		if maxDrop-breakMaster < 42 || protectMax != 0 {
			t.Fatalf("%.0f BPM missing break/drop contrast or protected channel lit: %d vs %d; protected %d", bpm, breakMaster, maxDrop, protectMax)
		}
	}
}

func TestMusicLEDOptInRemainsSoftAndLiveOnly(t *testing.T) {
	regular, armed, stopped := scoredFeature(t), scoredFeature(t), scoredFeature(t)
	for _, f := range []*Feature{regular, armed, stopped} {
		f.Config["showStyle"], f.Config["showAccent"] = "energetic", 1.
		f.clock.deck, f.clock.playing, f.clock.bpm = 1, true, 120
	}
	regular.Running, armed.Running = true, true // no Routes/no output loop
	armed.Config["showLEDStrobe"], stopped.Config["showLEDStrobe"] = true, true
	extraFrames := 0
	for i := 0; i < 360; i++ {
		hit := 0.
		if i%15 == 0 {
			hit = 1
		}
		for _, f := range []*Feature{regular, armed, stopped} {
			f.clock.updated = float64(i) / frameRate
		}
		sp := scoreSample(.8, .7, hit)
		base, accent, preview := scoreRender(regular, i, sp), scoreRender(armed, i, sp), scoreRender(stopped, i, sp)
		if !bytes.Equal(base, preview) {
			t.Fatalf("armed but stopped produced a different frame at %d", i)
		}
		extra := int(accent[bekBase+6]) - int(base[bekBase+6])
		if extra < 0 || extra > 31 {
			t.Fatalf("flash exceeded its soft amplitude cap: %d", extra)
		}
		if extra > 0 {
			extraFrames++
		}
		for _, off := range bekProtected {
			if accent[bekBase+off] != 0 {
				t.Fatalf("LED opt-in affected hardware CH%d", off+1)
			}
		}
		if accent[0] != base[0] || accent[15] != base[15] || accent[19] != base[19] {
			t.Fatal("LED accents move motors")
		}
	}
	if extraFrames < 4 || extraFrames > 45 {
		t.Fatalf("LED accent absent or effectively constant: %d frames", extraFrames)
	}
}

func TestScoreColorCrossfadesNeverUseAllThreePrimaries(t *testing.T) {
	for _, pairA := range scorePalettes {
		for _, pairB := range scorePalettes {
			for _, a := range pairA {
				for _, b := range pairB {
					for i := 0; i <= 100; i++ {
						c := scoreBlendRGB(a, b, float64(i)/100)
						if c[0] > 0 && c[1] > 0 && c[2] > 0 {
							t.Fatalf("%v -> %v uses RGB simultaneously at %d%%: %v", a, b, i, c)
						}
					}
				}
			}
		}
	}
}
