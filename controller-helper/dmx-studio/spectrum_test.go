package dmxstudio

import (
	"math"
	"testing"
)

func TestSpectrumStereoPeakAndGain(t *testing.T) {
	var d audioDSP
	var low audioDSP
	samples := make([]float32, 4096*4)
	for i := 0; i < 4096; i++ {
		v := float32(.25 * math.Sin(2*math.Pi*1000*float64(i)/44100))
		samples[i*4], samples[i*4+1] = v, -v
	}
	settings := audioSettings{Gain: 1, GateDB: -60, Sensitivity: 1}
	s := d.process(samples, 4096, 44100, settings)
	if len(s.Spectrum) != 16 || len(s.SpectrumHz) != 16 {
		t.Fatal("missing FFT bands")
	}
	peak := 0
	for i, value := range s.Spectrum {
		if value > s.Spectrum[peak] {
			peak = i
		}
		if math.IsNaN(value) || value < 0 || value > 1 {
			t.Fatal("invalid band energy")
		}
	}
	if s.SpectrumHz[peak] < 600 || s.SpectrumHz[peak] > 1600 || s.Spectrum[peak] < .4 {
		t.Fatal("stereo anti-phase peak lost or wrong frequency", peak, s.Spectrum)
	}
	settings.Gain = .01
	quiet := low.process(samples, 4096, 44100, settings)
	if quiet.Level >= s.Level || quiet.Spectrum[peak] >= s.Spectrum[peak]-.2 {
		t.Fatal("gain did not reduce analyzer response")
	}
	// A later frame must not mutate an already published spectrum slice.
	old := s.Spectrum[peak]
	d.process(make([]float32, len(samples)), 4096, 44100, settings)
	if s.Spectrum[peak] != old {
		t.Fatal("published spectrum aliases mutable DSP")
	}
}

func TestParkedBekboesIgnoresShowAndManualMotion(t *testing.T) {
	f := showFeature(t)
	patch, _ := objects(f.Config["patch"])
	patch[1]["motionEnabled"] = false
	patch[1]["parkPan"], patch[1]["parkTilt"], patch[1]["parkPanelPan"], patch[1]["parkPanelTilt"] = 133.0, 135.0, 123.0, 121.0
	for _, mode := range []string{"off", "beat", "audio", "hybrid"} {
		f.Config["musicMode"], f.Config["showStyle"], f.Config["pan"], f.Config["width"] = mode, "energetic", 65535.0, 65535.0
		for i := 0; i < 100; i++ {
			frame := f.Render(float64(i) / 30)[1]
			for ch, want := range map[int]byte{15: 133, 16: 135, 19: 123, 20: 121} {
				if frame[ch] != want {
					t.Fatalf("parked motor %d moved to%d", ch+1, frame[ch])
				}
			}
		}
	}
	delete(patch[1], "motionEnabled")
	if f.Render(50)[1][15] != 133 {
		t.Fatal("missing flag must default to parked")
	}
}
