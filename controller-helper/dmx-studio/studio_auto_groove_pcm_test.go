package dmxstudio

import (
	"math"
	"testing"
)

type grooveWindow struct {
	min, max        [8]int
	settled         map[[3]byte]bool
	starts, replies int
	sum             int
	samples         int
}

func (w *grooveWindow) add(f *Feature, frame []byte, reply bool) {
	if w.samples == 0 {
		for i := range w.min {
			w.min[i] = 255
		}
		w.settled = map[[3]byte]bool{}
	}
	for i, ch := range [...]int{0, 1, 15, 16, 19, 20, 2, 21} {
		w.min[i], w.max[i] = min(w.min[i], int(frame[ch])), max(w.max[i], int(frame[ch]))
	}
	if f.perf.score.goldAge > .55 && f.perf.score.sinceCue >= 1.2 {
		w.settled[[3]byte{frame[23], frame[24], frame[25]}] = true
	}
	if f.perf.score.onsetAge == 0 {
		w.starts++
	}
	if reply {
		w.replies++
	}
	w.sum += int(frame[21])
	w.samples++
}

func (w *grooveWindow) spans() (result [8]int) {
	for i := range result {
		result[i] = w.max[i] - w.min[i]
	}
	return result
}

func TestStudioAutoSustainsMusicalGrooveFromPCM(t *testing.T) {
	for _, bpm := range []float64{126.7, 174} {
		legacy, auto, held := scoredFeature(t), scoredFeature(t), scoredFeature(t)
		for _, f := range []*Feature{legacy, auto, held} {
			configureStudioAutoTest(t, f, map[string]any{
				"showStyle": "balanced", "intensity": 180.0, "width": 10000.0, "height": 14000.0, "white": 125.0,
				"red": 255.0, "green": 255.0, "blue": 255.0, "showAccent": .65,
				"showLasers": false, "showLEDStrobe": false, "showYellowStrobe": false,
			})
		}
		for _, f := range []*Feature{auto, held} {
			configureStudioAutoTest(t, f, map[string]any{"studioAuto": true})
		}
		// Both feeds have the same bed and clock. The uninterrupted dancing
		// feed also has actual PCM transients. No metadata changes anywhere.
		const rate = 24000
		const size = rate / int(frameRate)
		rhythm, sustained := make([]float32, size*4), make([]float32, size*4)
		var groovingDSP, audibleBedDSP audioDSP
		var beforeEarly, beforeLate, afterEarly, afterLate, noAttacks grooveWindow
		for i := 0; i < 46*int(frameRate); i++ {
			sec := float64(i) / frameRate
			for j := 0; j < size; j++ {
				t := float64(i*size+j) / rate
				phase := math.Mod(t*bpm/60, 1) * 60 / bpm
				body := .14*math.Sin(2*math.Pi*60*t) + .115*math.Sin(2*math.Pi*240*t) + .045*math.Sin(2*math.Pi*2520*t)
				// A saturated dance mix with rounded attacks. This test
				// passes through the actual capture DSP, not a fake spike.
				kick := .48 * math.Exp(-phase/.051) * math.Sin(2*math.Pi*59*phase)
				hatPhase := math.Mod(phase+30/bpm, 60/bpm)
				hat := .028 * math.Exp(-hatPhase/.016) * math.Sin(2*math.Pi*3450*t)
				v := float32(math.Tanh(1.72 * (body + kick + hat)))
				hold := float32(math.Tanh(1.72 * body))
				rhythm[j*4], rhythm[j*4+1] = v, v
				sustained[j*4], sustained[j*4+1] = hold, hold
			}
			realAudio := groovingDSP.process(rhythm, size, rate, audioSettings{Mode: "hybrid", Gain: 2, GateDB: -60, Sensitivity: 1})
			heldAudio := audibleBedDSP.process(sustained, size, rate, audioSettings{Mode: "hybrid", Gain: 2, GateDB: -60, Sensitivity: 1})
			for j, f := range []*Feature{legacy, auto, held} {
				if i%10 == 0 {
					f.clock.update(sec, sec, 120, clockSample{
						deck: 1, sourceOrigin: "local", sourceID: "same-track-identity", playing: true,
						bpm: bpm, beat: math.Mod(sec*bpm/60, 4), position: sec * 1000,
					})
				}
				input := realAudio
				if j == 2 {
					input = heldAudio
				}
				prevReply := f.perf.score.reply
				frame := scoreRender(f, i, input)
				turns := f.perf.score.reply != prevReply && f.perf.score.trigger == "groove_reply"
				if turns && f.perf.score.onsetAge != 0 {
					t.Fatalf("%.1f BPM reply triggered without an onset at %.2fs", bpm, sec)
				}
				if j > 0 {
					checkStudioAutoProtected(t, frame, i)
					if frame[2] > 180 || frame[21] > 180 || frame[15] > 235 {
						t.Fatal("hardware or brightness rail escaped")
					}
				}
				if frame[23] != 0 && frame[24] != 0 && frame[25] != 0 {
					t.Fatalf("%.1f BPM three-primary flood at %.2fs", bpm, sec)
				}
				switch {
				case j == 0 && sec >= 3 && sec < 10:
					beforeEarly.add(f, frame, turns)
				case j == 0 && sec >= 24:
					beforeLate.add(f, frame, turns)
				case j == 1 && sec >= 3 && sec < 10:
					afterEarly.add(f, frame, turns)
				case j == 1 && sec >= 24:
					afterLate.add(f, frame, turns)
				case j == 2 && sec >= 24:
					noAttacks.add(f, frame, turns)
				}
			}
		}
		t.Logf("%.1f BPM late genuine attacks=%d, sustained bed attacks=%d; settled RGB legacy=%v auto=%v bed=%v; Auto early→late spans [Spider pan/tilt, BEK pan/tilt/pan2/tilt2, two dimmers] %v→%v (legacy %v→%v); Auto late replies=%d, early/late mean master=%d/%d", bpm, afterLate.starts, noAttacks.starts, beforeLate.settled, afterLate.settled, noAttacks.settled, afterEarly.spans(), afterLate.spans(), beforeEarly.spans(), beforeLate.spans(), afterLate.replies, afterEarly.sum/afterEarly.samples, afterLate.sum/afterLate.samples)
		motions := afterLate.spans()
		if afterLate.starts < 20 || afterLate.replies < 2 || len(afterLate.settled) < 2 || motions[6] < 12 || motions[7] < 12 {
			t.Fatalf("%.1f BPM: mature groove should preserve intentional rhythm/look changes", bpm)
		}
		for i := 0; i < 6; i++ {
			if motions[i] < 13 {
				t.Fatalf("%.1f BPM: late movement flattened at simulated axis %d (%d)", bpm, i, motions[i])
			}
		}
		if noAttacks.replies != 0 || len(noAttacks.settled) != 1 || noAttacks.spans()[7] != 0 {
			t.Fatalf("%.1f BPM: same clock but no audio attack scheduled a cue", bpm)
		}
		if beforeLate.replies != 0 || len(beforeLate.settled) != 1 {
			t.Fatalf("%.1f BPM: Studio call/response leaked into the unchanged manual owner", bpm)
		}
	}
}
