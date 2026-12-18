package dmxstudio

import (
	"crypto/sha256"
	"fmt"
	"math"
	"testing"
)

// Also compiled against unmodified 1.2.7. No API action for Start, no output loop,
// no live adapter. Full fingerprints prove unchanged unarmed/legacy rendering.
func ledPunchTraceFeature(t *testing.T, auto bool, style string, armed bool) *Feature {
	t.Helper()
	f := scoredFeature(t)
	if f.Config["showLEDStrobe"] != false {
		t.Fatal("the installed safety default must stay unarmed")
	}
	configureStudioAutoTest(t, f, map[string]any{
		"studioAuto": auto, "showStyle": style, "showAccent": .80, "intensity": 255.0,
		"showLEDStrobe": armed, "showLasers": false, "showYellowStrobe": false,
	})
	f.Running = true // Synthetic state only; f.Routes remains empty.
	if len(f.Routes) != 0 || f.looping {
		t.Fatal("the reference trace must not use real output or the render loop")
	}
	return f
}

func ledPunchTraceFrame(f *Feature, i int, bpm float64) []byte {
	now := float64(i) / frameRate
	phase := now*bpm/60 - math.Floor(now*bpm/60)
	s := scoreSample(.50, .43, .22)
	s.High = .26
	if phase < .13 {
		s.Hit = .93
	}
	if i >= 1200 && i < 1500 { // force a larger musical event later
		s.Level, s.Bass, s.Mid, s.Response = .75, .71, .63, .75
	}
	if i >= 840 && i < 960 {
		s.Available = false
	}
	if i%5 == 0 && !(i >= 1230 && i < 1350) {
		f.clock.update(now, now, 120, clockSample{
			deck: 2, sourceOrigin: "local", sourceID: "synthetic-exact-score",
			playing: true, bpm: bpm, beat: math.Mod(now*bpm/60, 4), position: math.NaN(),
		})
	}
	patch, _ := objects(f.Config["patch"])
	f.lastOutputAt, f.lastOutputSignature = now-1/frameRate, patchSignature(patch)
	return scoreRender(f, i, s)
}

func ledPunchTraceOrdinary(address int) bool {
	return address == 3 || address >= 5 && address <= 12 || address == 22
}

func TestStudioLEDPunchPairedTrace127(t *testing.T) {
	for _, tc := range []struct {
		label, style string
		auto, armed  bool
	}{
		{"legacy-energetic-armed", "energetic", false, true},
		{"studio-balanced-armed", "balanced", true, true},
		{"studio-energetic-unarmed", "energetic", true, false},
		{"studio-energetic-armed", "energetic", true, true},
	} {
		for _, bpm := range []float64{85, 128, 174} {
			t.Run(fmt.Sprintf("%s-%g", tc.label, bpm), func(t *testing.T) {
				f := ledPunchTraceFeature(t, tc.auto, tc.style, tc.armed)
				full, protected := sha256.New(), sha256.New()
				for i := 0; i < 60*int(frameRate); i++ {
					data := ledPunchTraceFrame(f, i, bpm)
					full.Write(data)
					for j := range data {
						if ledPunchTraceOrdinary(j + 1) {
							data[j] = 0
						}
					}
					protected.Write(data)
				}
				t.Logf("TRACE %s-%g full=%x protected=%x", tc.label, bpm, full.Sum(nil), protected.Sum(nil))
			})
		}
	}
}
