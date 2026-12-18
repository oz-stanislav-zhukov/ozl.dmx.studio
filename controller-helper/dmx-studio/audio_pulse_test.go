package dmxstudio

import (
	"fmt"
	"math"
	"testing"
	"time"
)

type pulseStrike struct {
	at    float64
	voice int
	gain  float64
}

const (
	pulseKick = iota
	pulseSnare
	pulseHat
)

func synthPulseStrikes(bpm, start, stop float64, voice func(int) int) []pulseStrike {
	var out []pulseStrike
	for beat := 0; ; beat++ {
		t := start + float64(beat)*60/bpm
		if t >= stop {
			return out
		}
		out = append(out, pulseStrike{t, voice(beat), 1})
	}
}

func synthPulseWave(rate int, duration float64, strikes []pulseStrike, pad bool, stereo bool) []float32 {
	out := make([]float32, int(duration*float64(rate))*4)
	if pad {
		for f := 0; f < len(out)/4; f++ {
			t := float64(f) / float64(rate)
			out[f*4] = float32(.021 * math.Sin(2*math.Pi*315*t))
		}
	}
	for _, hit := range strikes {
		for offset := 0; offset < rate*19/100; offset++ {
			f := int(math.Round(hit.at*float64(rate))) + offset
			if f < 0 || f >= len(out)/4 {
				continue
			}
			t := float64(offset) / float64(rate)
			ramp := math.Min(1, t/.004)
			var v float64
			switch hit.voice {
			case pulseKick:
				phase := 2 * math.Pi * (63*t + 14*.023*(1-math.Exp(-t/.023)))
				v = .47 * ramp * math.Exp(-t/.052) * math.Sin(phase)
			case pulseSnare:
				v = .30 * ramp * math.Exp(-t/.036) *
					(.52*math.Sin(2*math.Pi*310*t) + .31*math.Sin(2*math.Pi*1351*t) + .17*math.Sin(2*math.Pi*3177*t))
			case pulseHat:
				v = .038 * ramp * math.Exp(-t/.016) * math.Sin(2*math.Pi*7801*t)
			}
			out[f*4] += float32(v * hit.gain)
		}
	}
	for f := 0; f < len(out)/4; f++ {
		out[f*4+1] = out[f*4]
		if stereo {
			out[f*4+1] *= -1
		}
	}
	return out
}

func walkPulseBlocks(d *audioDSP, samples []float32, rate int, batches []int, visit func(audioSnapshot, float64)) audioSnapshot {
	settings := audioSettings{Gain: .25, GateDB: -60, Sensitivity: 1}
	var snapshot audioSnapshot
	for at, chunk := 0, 0; at < len(samples)/4; chunk++ {
		n := min(batches[chunk%len(batches)], len(samples)/4-at)
		snapshot = d.process(samples[at*4:(at+n)*4], n, uint32(rate), settings)
		at += n
		if visit != nil {
			visit(snapshot, float64(at)/float64(rate))
		}
	}
	return snapshot
}

func expectAudioPulse(t *testing.T, snapshot audioSnapshot, bpm, minConfidence float64) {
	t.Helper()
	if snapshot.Pulse == nil || snapshot.Pulse.State != "tracking" ||
		math.Abs(snapshot.Pulse.BPM-bpm) > .9 || snapshot.Pulse.Confidence < minConfidence {
		t.Fatalf("expected %.1f +/- .9 BPM confidence >= %.2f; observed %+v", bpm, minConfidence, snapshot.Pulse)
	}
}

func TestAudioPulseMusicPatterns(t *testing.T) {
	const rate = 48000
	const duration = 10.0
	for _, tc := range []struct {
		name, description string
		bpm, minimum      float64
		strikes           func(float64) []pulseStrike
	}{
		{"four-on-floor", "strong periodic kicks, weak hats on the offbeats", 126.7, .81, func(bpm float64) []pulseStrike {
			return append(synthPulseStrikes(bpm, .24, duration, func(int) int { return pulseKick }),
				synthPulseStrikes(bpm, .24+30/bpm, duration, func(int) int { return pulseHat })...)
		}},
		{"dnb-two-step", "snare marks 2/4, kick lands on 1 and the & after 3", 174, .66, func(bpm float64) []pulseStrike {
			v := synthPulseStrikes(bpm, .24, duration, func(i int) int {
				if i%2 == 0 {
					return pulseKick
				}
				return pulseSnare
			})
			for i := range v {
				if i%4 == 2 {
					v[i].at += 30 / bpm
				}
			}
			return append(v, synthPulseStrikes(bpm*2, .24, duration, func(int) int { return pulseHat })...)
		}},
		{"half-time", "observed slower pulse, not silently doubled", 83.5, .80, func(bpm float64) []pulseStrike {
			return synthPulseStrikes(bpm, .24, duration, func(int) int { return pulseSnare })
		}},
		{"double-time", "observed quicker pulse, not silently halved", 167, .81, func(bpm float64) []pulseStrike {
			return synthPulseStrikes(bpm, .24, duration, func(int) int { return pulseKick })
		}},
		{"offbeat", "shifted pulse phase, strong syncopation and a missing kick", 141.5, .67, func(bpm float64) []pulseStrike {
			v := synthPulseStrikes(bpm, .24+30/bpm, duration, func(int) int { return pulseKick })
			v = append(v[:6], v[7:]...)
			for i := 3; i < 22; i += 8 {
				v = append(v, pulseStrike{.24 + float64(i)*60/bpm, pulseSnare, .7})
			}
			return v
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			samples := synthPulseWave(rate, duration, tc.strikes(tc.bpm), true, true)
			var normal, batched audioDSP
			first := 0.0
			last := walkPulseBlocks(&normal, samples, rate, []int{480}, func(s audioSnapshot, at float64) {
				if first == 0 && s.Pulse != nil && s.Pulse.State == "tracking" && math.Abs(s.Pulse.BPM-tc.bpm) <= .9 {
					first = at
				}
			})
			if last.Pulse == nil || last.Pulse.State != "tracking" {
				t.Logf("recent audio onsets: %.3f", normal.pulse.events[:normal.pulse.count])
			}
			expectAudioPulse(t, last, tc.bpm, tc.minimum)
			// PCM read callback packet sizes may vary with CPU load. All pulse
			// decisions still use the exact same 10 ms PCM windows.
			uneven := walkPulseBlocks(&batched, samples, rate, []int{17, 333, 4096, 581, 7}, nil)
			if uneven.Pulse == nil || *uneven.Pulse != *last.Pulse ||
				normal.pulse.lastEvent != batched.pulse.lastEvent || normal.pulse.count != batched.pulse.count {
				t.Fatalf("callback batching changed pulse: regular %+v, uneven %+v", last.Pulse, uneven.Pulse)
			}
			maxAcquisition := 8.0
			if tc.bpm >= 125 {
				maxAcquisition = 6
			}
			if first == 0 || first > maxAcquisition {
				t.Fatalf("did not acquire the correct pulse promptly: %.3f s", first)
			}
			t.Logf("%s; %.1f BPM (expected %.1f), confidence %.2f, first confirmation %.2fs",
				tc.description, last.Pulse.BPM, tc.bpm, last.Pulse.Confidence, first)
		})
	}
}

func TestAudioPulseQuietDropAndUncertain(t *testing.T) {
	const rate = 44100
	const duration = 15.0
	a := synthPulseStrikes(120, .15, 4.4, func(int) int { return pulseKick })
	b := synthPulseStrikes(155, 7.0, duration, func(i int) int {
		if i%2 == 0 {
			return pulseKick
		}
		return pulseSnare
	})
	var d audioDSP
	freshConfirmation := 0.0
	last := walkPulseBlocks(&d, synthPulseWave(rate, duration, append(a, b...), false, false), rate, []int{441}, func(s audioSnapshot, at float64) {
		switch {
		case at > 4.31 && at <= 4.32:
			expectAudioPulse(t, s, 120, .80)
		case at > 5.4 && at < 7.0:
			if s.State != "silent" || s.Pulse != nil {
				t.Fatalf("silence published a tempo: %.3f %s %+v", at, s.State, s.Pulse)
			}
		case at >= 7.02 && at < 8.8:
			if s.Pulse != nil && s.Pulse.State == "tracking" {
				t.Fatalf("quiet break leaked clock into a new drop: %.3f %+v", at, s.Pulse)
			}
		case at >= 8.8 && freshConfirmation == 0:
			if s.Pulse != nil && s.Pulse.State == "tracking" {
				expectAudioPulse(t, s, 155, .78)
				freshConfirmation = at
			}
		}
	})
	if freshConfirmation < 8.8 || freshConfirmation > 11 {
		t.Fatalf("drop reacquired after %.3f s", freshConfirmation)
	}
	if last.Pulse != nil {
		expectAudioPulse(t, last, 155, .79)
	}
	t.Logf("old 120 BPM released in a quiet breakdown; new drop confirmed 155 after %.2fs of new attacks", freshConfirmation-7)

	var pad, hats, irregular audioDSP
	irreg := []pulseStrike{}
	for _, at := range []float64{.14, .67, .83, 1.55, 1.9, 2.41, 3.32, 3.93, 4.71, 4.96, 5.29, 5.80, 6.63, 7.24, 7.39, 8.11} {
		irreg = append(irreg, pulseStrike{at, pulseKick, 1})
	}
	for _, item := range []struct {
		name string
		d    *audioDSP
		data []pulseStrike
	}{
		{"sustained-tone", &pad, nil},
		{"treble-ticks", &hats, synthPulseStrikes(173, .24, 9, func(int) int { return pulseHat })},
		{"irregular", &irregular, irreg},
	} {
		walkPulseBlocks(item.d, synthPulseWave(rate, 9, item.data, true, false), rate, []int{441}, func(s audioSnapshot, at float64) {
			if s.Pulse != nil && s.Pulse.State == "tracking" {
				t.Errorf("%s fabricated %.1f BPM at %.2fs", item.name, s.Pulse.BPM, at)
			}
		})
	}
}

func TestAudioPulseSourceResetAndClockPrecedence(t *testing.T) {
	const rate = 48000
	var d audioDSP
	s := walkPulseBlocks(&d, synthPulseWave(rate, 6, synthPulseStrikes(170, .2, 6, func(int) int { return pulseKick }), true, false), rate, []int{480}, nil)
	expectAudioPulse(t, s, 170, .80)
	input := toneBlock(44100, 0, 441, 315, .035, false)
	newSource := d.process(input, 441, 44100, audioSettings{Gain: .25, GateDB: -60, Sensitivity: 1})
	if newSource.Pulse == nil || newSource.Pulse.State != "acquiring" || newSource.Pulse.Confidence != 0 {
		t.Fatalf("sample-rate change inherited old confidence: %+v", newSource.Pulse)
	}
	f, err := NewFeature(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	f.Config["musicMode"], f.Config["bpm"] = "hybrid", 119.2
	f.audio.configure(f.Config)
	f.audio.publish(s, time.Now(), f.audio.generation)
	if c := f.clockStatusLocked(0); c["bpm"] != 119.2 || c["source"] != "manual" {
		t.Fatal("PCM observer overrode the operator tempo", c)
	}
	f.clock.update(.1, .1, 119.2, clockSample{deck: 2, bpm: 147.4, playing: true, sourceOrigin: "local", position: math.NaN()})
	if c := f.clockStatusLocked(.2); c["bpm"] != 147.4 || c["source"] != "deck" {
		t.Fatal("PCM observer overrode the real Engine tempo", c)
	}
	f.audio.publish(s, time.Now().Add(-400*time.Millisecond), f.audio.generation)
	if got := f.audio.snapshot(); got.Available || got.State != "stale" || got.Pulse != nil {
		t.Fatalf("disconnected writer left stale confidence visible: %+v", got.Pulse)
	}
	if c := f.clockStatusLocked(3); c["bpm"] != 119.2 || c["source"] != "manual" {
		t.Fatal("expired Engine signal did not fall back to the operator", c)
	}
}

func BenchmarkAudioPulseProcess(b *testing.B) {
	const rate = 48000
	const frames = rate / 100
	samples := synthPulseWave(rate, 4, synthPulseStrikes(174, .04, 4, func(int) int { return pulseKick }), true, false)
	settings := audioSettings{Gain: .25, GateDB: -60, Sensitivity: 1}
	var d audioDSP
	b.ReportAllocs()
	for i := 0; i < b.N; i++ {
		at := frames * (i % (len(samples) / 4 / frames))
		if !d.process(samples[4*at:4*(at+frames)], frames, rate, settings).Available {
			b.Fatal(fmt.Sprintf("invalid block at %d", at))
		}
	}
}

func TestAudioPulseContinuousTempoChange(t *testing.T) {
	const rate = 48000
	a := synthPulseStrikes(108, .22, 5.8, func(int) int { return pulseKick })
	b := synthPulseStrikes(154, 5.8, 15, func(int) int { return pulseKick })
	var d audioDSP
	var before, after float64
	last := walkPulseBlocks(&d, synthPulseWave(rate, 15, append(a, b...), true, true), rate, []int{480}, func(s audioSnapshot, at float64) {
		if s.Pulse == nil || s.Pulse.State != "tracking" {
			return
		}
		if at > 4.8 && at < 5.7 && math.Abs(s.Pulse.BPM-108) <= .9 {
			before = at
		}
		if at > 7.2 && math.Abs(s.Pulse.BPM-108) <= .9 {
			t.Fatalf("expired 108 BPM kept through %.2f seconds of audible new tempo: %+v", at-5.8, s.Pulse)
		}
		if at > 5.8 && after == 0 && math.Abs(s.Pulse.BPM-154) <= .9 {
			after = at
		}
	})
	expectAudioPulse(t, last, 154, .80)
	if before == 0 || after == 0 || after-5.8 > 7 {
		t.Fatalf("could not track both tempi without a silence reset: %v / %v", before, after)
	}
	t.Logf("108→154 BPM without silence: old fit dropped when the new beat grid diverged; new fit confirmed after %.2fs", after-5.8)
}
