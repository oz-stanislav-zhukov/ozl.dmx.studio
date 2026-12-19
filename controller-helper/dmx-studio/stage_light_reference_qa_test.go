package dmxstudio

import (
	"crypto/sha256"
	"math"
	"testing"
)

// Paired A/B trace: identical synthetic input and true render-time flags, but
// Render only, no routes, no real sender and no device loop.
func TestMusicalCandidateReferenceDigest(t *testing.T) {
	for _, tc := range []struct {
		label, style string
		auto, park   bool
	}{
		{"legacy", "energetic", false, false},
		{"studio-balanced", "balanced", true, false},
		{"studio-energetic-moving", "energetic", true, false},
		{"studio-energetic-parked", "energetic", true, true},
	} {
		hashFull, hashSafety := sha256.New(), sha256.New()
		f := scoredFeature(t)
		patch, _ := objects(f.Config["patch"])
		if tc.park {
			patch[1]["motionEnabled"] = false
			patch[1]["parkPan"], patch[1]["parkTilt"] = 133.0, 135.0
			patch[1]["parkPanelPan"], patch[1]["parkPanelTilt"] = 123.0, 121.0
		}
		configureStudioAutoTest(t, f, map[string]any{
			"studioAuto": tc.auto, "showStyle": tc.style, "intensity": 255.0,
			"showLasers": !tc.auto, "showYellowStrobe": !tc.auto, "showLEDStrobe": true, "showYellowSpeed": 60.0,
		})
		f.Running = true // Memory-only.
		if len(f.Routes) != 0 || f.looping {
			t.Fatal("Reference trace must not have a live renderer or transport")
		}
		for i := 0; i < 2400; i++ {
			sec := float64(i) / frameRate
			bpm := 85.0
			if sec > 40 {
				bpm = 147
			}
			s := scoreSample(.53, .43, .15)
			s.High = .28
			pause := i > 1100 && i < 1190
			if i%19 < 3 {
				s.Hit = .93
			}
			if i > 1777 && i < 1882 {
				s.Available = false
			}
			if i%5 == 0 || i == 1190 {
				f.clock.update(sec, sec, 120, clockSample{
					deck: 2, sourceOrigin: "local", sourceID: "clock-stub", playing: !pause,
					bpm: bpm, beat: math.Mod(sec*bpm/60, 4), position: sec * 1000,
				})
			}
			b := scoreRender(f, i, s)
			if tc.auto {
				checkStudioChannels(t, b, i, tc.style == "energetic" && !tc.park)
			}
			hashFull.Write(b)
			masked := append([]byte(nil), b...)
			for _, n := range [...]int{3, 5, 6, 7, 8, 9, 10, 11, 12, 22, 24, 25, 26, 27} {
				masked[n-1] = 0
			}
			hashSafety.Write(masked)
		}
		t.Logf("TRACE %s full=%x nonlight=%x", tc.label, hashFull.Sum(nil), hashSafety.Sum(nil))
	}
}
