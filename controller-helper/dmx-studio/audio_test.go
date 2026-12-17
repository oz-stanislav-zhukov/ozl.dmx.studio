package dmxstudio

import (
	"math"
	"testing"
	"time"
)

func toneBlock(rate, offset, n int, freq, amp float64, opposite bool) []float32 {
	out := make([]float32, n*4)
	for i := 0; i < n; i++ {
		v := float32(amp * math.Sin(2*math.Pi*freq*float64(offset+i)/float64(rate)))
		out[i*4] = v
		out[i*4+1] = v
		if opposite {
			out[i*4+1] = -v
		}
	}
	return out
}
func analyzeTone(freq float64, opposite bool) audioSnapshot {
	var d audioDSP
	var s audioSnapshot
	settings := audioSettings{Gain: 1, GateDB: -60, Sensitivity: 1}
	for i := 0; i < 100; i++ {
		s = d.process(toneBlock(44100, i*441, 441, freq, .15, opposite), 441, 44100, settings)
	}
	return s
}
func TestAudioBandsAndStereo(t *testing.T) {
	low, high := analyzeTone(70, false), analyzeTone(5000, false)
	if low.Bass < low.High+.2 || high.High < high.Bass+.2 {
		t.Fatalf("bands: low=%+v high=%+v", low, high)
	}
	opposite := analyzeTone(70, true)
	if math.Abs(opposite.Level-low.Level) > .001 {
		t.Fatal("opposite-phase stereo canceled audio energy")
	}
	if low.Level <= 0 || low.Response <= 0 || low.Response > 1 || math.IsNaN(low.DBFS) {
		t.Fatal("invalid real-audio response")
	}
}
func TestAudioSilenceAndInvalidSamples(t *testing.T) {
	var d audioDSP
	settings := audioSettings{Gain: 2, GateDB: -60, Sensitivity: 1}
	var s audioSnapshot
	for i := 0; i < 50; i++ {
		d.process(toneBlock(48000, i*480, 480, 70, .1, false), 480, 48000, settings)
	}
	zeros := make([]float32, 480*4)
	zeros[0] = float32(math.NaN())
	zeros[1] = float32(math.Inf(1))
	for i := 0; i < 250; i++ {
		s = d.process(zeros, 480, 48000, settings)
	}
	if s.State != "silent" || s.Response != 0 || s.Level != 0 || math.IsNaN(s.DBFS) {
		t.Fatalf("silence did not close response: %+v", s)
	}
	if bad := d.process(nil, 100, 0, settings); bad.Available {
		t.Fatal("invalid sample format marked available")
	}
}
func TestMusicModesAndStale(t *testing.T) {
	f, err := NewFeature(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	c := spiderConfig(t, f)
	c["intensity"] = 100.0
	config, err := f.Validated(c)
	if err != nil {
		t.Fatal(err)
	}
	f.Config = config
	f.customProfiles, _ = parseProfiles(config["customProfiles"])
	f.Config["musicMode"] = "off"
	if got := f.Render(0)[1][2]; got != 100 {
		t.Fatalf("off changed original intensity: %d", got)
	}
	f.Config["musicMode"] = "beat"
	a, b := f.Render(0)[1][2], f.Render(.25)[1][2]
	if a <= b || a > 100 {
		t.Fatalf("beat pulse: %d %d", a, b)
	}
	f.clock.deck = 1
	f.clock.playing = false
	if f.Render(0)[1][2] != 0 {
		t.Fatal("paused deck beat mode stayed lit")
	}
	f.clock.deck = 0
	for _, mode := range []string{"audio", "hybrid"} {
		f.Config["musicMode"] = mode
		f.audio.configure(f.Config)
		generation := f.audio.generation
		f.audio.publish(audioSnapshot{Enabled: true, Available: true, State: "listening", Level: .6, Hit: .5, Response: .4}, time.Now(), generation)
		got := f.Render(0)[1][2]
		if got == 0 || got > 100 {
			t.Fatalf("%s exceeded intensity cap: %d", mode, got)
		}
		f.audio.publish(audioSnapshot{Enabled: true, Available: true, State: "listening", Level: 1, Response: 1}, time.Now().Add(-time.Second), generation)
		if f.Render(0)[1][2] != 0 {
			t.Fatalf("%s used stale audio", mode)
		}
		if s := f.audio.snapshot(); s.State != "stale" || s.Available || s.Response != 0 {
			t.Fatal("stale status not fail-closed")
		}
	}
	for key, value := range map[string]any{"musicMode": "wrong", "audioGain": 0.0, "audioGateDB": -100.0, "audioSensitivity": 5.0} {
		if _, err := f.Validated(map[string]any{key: value}); err == nil {
			t.Fatalf("accepted invalid %s", key)
		}
	}
}
func TestAudioConfigGeneration(t *testing.T) {
	f, err := NewFeature(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	previous := f.audio.generation
	f.Config["musicMode"] = "audio"
	f.audio.configure(f.Config)
	f.audio.publish(audioSnapshot{Enabled: true, Available: true, State: "listening", Response: 1}, time.Now(), previous)
	if s := f.audio.snapshot(); s.Available || s.State != "connecting" {
		t.Fatal("old settings generation replaced current state")
	}
}
