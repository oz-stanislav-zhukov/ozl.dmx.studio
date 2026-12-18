package dmxstudio

import (
	"crypto/sha256"
	"fmt"
	"math"
	"testing"
)

func deviceAuditAuto(t *testing.T, enabled bool) *Feature {
	t.Helper()
	f := scoredFeature(t)
	f.Config["studioAuto"] = enabled
	f.Config["width"], f.Config["height"] = 10000.0, 14000.0
	f.Config["showLasers"], f.Config["showLEDStrobe"], f.Config["showYellowStrobe"] = false, false, false
	patch, _ := objects(f.Config["patch"])
	patch[0]["motionEnabled"] = true
	return f
}

func deviceAuditSignal(f *Feature, i int, bpm float64) audioSnapshot {
	sec := float64(i) / frameRate
	if i%10 == 0 {
		f.clock.update(sec, sec, bpm, clockSample{
			deck: 1, sourceOrigin: "local", sourceID: "fixed-test-only", playing: true,
			bpm: bpm, beat: math.Mod(sec*bpm/60, 4), position: sec * 1000,
		})
	}
	phase := math.Mod(sec*bpm/60, 1)
	thump := math.Exp(-phase * 16)
	return scoreSample(.43+.24*thump, .34+.56*thump, thump)
}

func TestDeviceMergeUnchangedAutoFrameTrace(t *testing.T) {
	h := sha256.New()
	ticks := 0
	for _, bpm := range []float64{128, 174} {
		for _, studio := range []bool{false, true} {
			f := deviceAuditAuto(t, studio)
			for i := 0; i < 1800; i++ {
				frame := scoreRender(f, i, deviceAuditSignal(f, i, bpm))
				checkStudioAutoProtected(t, frame, i)
				h.Write(frame)
				ticks++
			}
		}
	}
	fmt.Printf("AUTO_UNCHANGED %d %x\n", ticks*512, h.Sum(nil))
}
