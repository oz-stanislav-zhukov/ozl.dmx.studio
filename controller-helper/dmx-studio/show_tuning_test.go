package dmxstudio

import (
	"math"
	"os"
	"regexp"
	"strings"
	"testing"
)

// Every key used in code exists in the table and every row is used.
func TestTuningTableMatchesCode(t *testing.T) {
	var code strings.Builder
	files, _ := os.ReadDir(".")
	for _, file := range files {
		if strings.HasSuffix(file.Name(), ".go") && !strings.HasSuffix(file.Name(), "_test.go") {
			raw, _ := os.ReadFile(file.Name())
			code.Write(raw)
		}
	}
	for _, s := range tuningSpecs {
		if s.Def < s.Min || s.Def > s.Max || s.Step <= 0 {
			t.Error("bad row", s)
		}
	}
	for _, m := range regexp.MustCompile(`at\("([a-z.A-Z]+)"\)|span\("([a-zA-Z.]+)", "([a-zA-Z.]+)"\)`).FindAllStringSubmatch(code.String(), -1) {
		for _, key := range m[1:] {
			if _, ok := tuningByKey[key]; key != "" && !ok {
				t.Error("unknown key", key)
			}
		}
	}
	for _, part := range []string{"bek.head.", "bek.panel."} {
		for _, stage := range []string{"calm", "build", "drop"} {
			if tuningByKey[part+stage].Max == 0 {
				t.Error(part, stage)
			}
		}
	}
}

func TestQuietLooksRespectLimits(t *testing.T) {
	for _, c := range []struct {
		tune   tuning
		lo, hi float64
	}{
		{tuning{"spider.wave.cycles": 0.}, 50, 220},
		{tuning{"spider.calm.cycles": 0.}, 2, 255},
		{tuning{"spider.wave.cycles": 0., "spider.calm.low": 80., "spider.calm.high": 90.}, 80, 90},
		{tuning{"spider.wave.cycles": 0., "spider.calm.cycles": 0.}, 50, 220},
	} {
		lo, hi, phase, last := 255., 0., 0., -1.
		for i := 0; i < 2000; i++ {
			phase = c.tune.quietAdvance(phase, 1/frameRate, .5)
			v := c.tune.quietLevel(phase, 0, 0)
			lo, hi = math.Min(lo, v), math.Max(hi, v)
			if last >= 0 && math.Abs(v-last) > 40 {
				t.Fatal("jump", last, v)
			}
			last = v
		}
		if math.Abs(lo-c.lo) > 1 || math.Abs(hi-c.hi) > 1 {
			t.Fatal(c.tune, lo, hi)
		}
	}
	// Default alternation crosses between the looks without a step.
	phase, last := 0., -1.
	for i := 0; i < 2000; i++ {
		phase = tuning(nil).quietAdvance(phase, 1/frameRate, 1)
		if v := tuning(nil).quietLevel(phase, 2, 0); last >= 0 && math.Abs(v-last) > 45 {
			t.Fatal("jump at", phase, last, v)
		} else {
			last = v
		}
	}
}

// Addresses 1-4 and 5-8 are red, green, blue, white; leg two is upside down.
func TestWaveMatchesColourOrHeight(t *testing.T) {
	only := tuning{"spider.calm.cycles": 0.}
	for n := 0; n < 40; n++ {
		phase := float64(n) / 10
		for i := 0; i < 4; i++ {
			if only.quietLevel(phase, i, 1) != only.quietLevel(phase, i+4, 1) {
				t.Fatal("colours differ", phase, i)
			}
			if only.quietLevel(phase, i, 0) != only.quietLevel(phase, 7-i, 0) {
				t.Fatal("heights differ", phase, i)
			}
		}
	}
	for chance, want := range map[float64][2]int{0: {0, 0}, 50: {60, 140}, 100: {200, 200}} {
		fr := showFrame{fresh: true, dt: 1 / frameRate, tune: tuning{"spider.wave.match": chance}, look: phraseLook{soft: true}}
		r := liveResponse{}
		runs, matched, last := 0, 0, 1.
		for runs < 200 {
			r.update(&fr, audioSnapshot{Level: .4, Bass: .2, Mid: .4, High: .2})
			if r.softPhase < last {
				runs++
				if r.matched {
					matched++
				}
			}
			last = r.softPhase
		}
		if matched < want[0] || matched > want[1] {
			t.Fatal(chance, matched)
		}
	}
}

// The owner's thresholds move the moment a look starts; defaults are the old
// constants, which the existing director tests already pin.
func TestSwitchingThresholds(t *testing.T) {
	first := func(tune tuning) float64 {
		d := showDirector{}
		for i := 0; i < 900; i++ {
			beats := float64(i) / 15
			hit, bass := 0., .5
			if i%15 < 3 {
				hit, bass = 1, .62
			}
			if d.update(directorInput{Tune: tune, EnergeticStudio: true, Beats: beats, Seconds: beats / 2, BPM: 120, Level: .6, Bass: bass, Mid: .4, Hit: hit, Fresh: true, Playing: true}).Stage == "drop" {
				return beats
			}
		}
		return -1
	}
	if early, normal := first(tuning{"mode.drop.hits": 1.}), first(nil); early < 0 || normal <= early {
		t.Fatal("hits in a row do not move the drop", early, normal)
	}
	for _, tune := range []tuning{{"mode.drop.bass": 90.}, {"mode.drop.level": 90.}} {
		if at := first(tune); at >= 0 {
			t.Fatal("drop ignores", tune, at)
		}
	}
	fr := showFrame{trackRank: .5}
	if fr.quietPlace() || fr.loudPlace() {
		t.Fatal("middle of a track")
	}
	fr.tune = tuning{"mode.calm.quiet": 60.}
	if !fr.quietPlace() {
		t.Fatal("quiet threshold ignored")
	}
}

func TestBandBordersApplyWithoutRestart(t *testing.T) {
	tone := func(hz float64, bands audioBands) audioSnapshot {
		d, s := audioDSP{}, audioSnapshot{}
		buf := make([]float32, 480*4)
		for n := 0; n < 60; n++ {
			for i := 0; i < 480; i++ {
				v := float32(.4 * math.Sin(2*math.Pi*hz*float64(n*480+i)/48000))
				buf[i*4], buf[i*4+1] = v, v
			}
			s = d.process(buf, 480, 48000, audioSettings{Gain: 1, GateDB: -60, Sensitivity: 1, Bands: bands})
		}
		return s
	}
	narrow, wide := tone(300, audioBands{30, 180, 2200}), tone(300, audioBands{30, 500, 2200})
	if wide.Bass <= narrow.Bass || wide.Mid >= narrow.Mid || tone(300, audioBands{}).Bass != narrow.Bass {
		t.Fatal(narrow.Bass, wide.Bass, narrow.Mid, wide.Mid)
	}
	a := newAudioEngine()
	c := map[string]any{"musicMode": "hybrid", "audioGain": 1., "audioGateDB": -60., "audioSensitivity": 1.}
	a.configure(c)
	before := a.generation
	c["showTuning"] = map[string]any{"mode.band.bassTo": 250.}
	if a.configure(c); a.generation != before || a.settings.Bands.BassTo != 250 {
		t.Fatal("borders restarted the audio", a.settings)
	}
}

func TestPanWindowNeverLeavesRange(t *testing.T) {
	tune := tuning{"bek.pan.from": 60., "bek.pan.to": 140., "bek.pan.stepMin": 30., "bek.pan.stepMax": 30.}
	for current := 0; current <= 235; current++ {
		for event := uint64(0); event < 300; event++ {
			got := tune.panTarget(current, event)
			if got != current && (got < 60 || got > 140 || abs(got-current) < 30) {
				t.Fatal(current, got)
			}
		}
	}
}

func TestTuneActionStoresOnlyChanges(t *testing.T) {
	f, err := NewFeature(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	send := func(values map[string]any) error {
		_, err := f.Action(map[string]any{"action": "tune", "values": values})
		return err
	}
	if err := send(map[string]any{"spider.calm.low": 70., "bek.pan.to": 200.}); err != nil {
		t.Fatal(err)
	}
	again, err := NewFeature(f.state)
	if err != nil || tuningOf(again.Config).at("spider.calm.low") != 70 || tuningOf(again.Config).at("bek.pan.to") != 200 {
		t.Fatal("not stored", err, again.Config["showTuning"])
	}
	for _, bad := range []map[string]any{{"nope": 1.}, {"bek.pan.to": 236.}, {"spider.calm.low": "x"}, {}} {
		if send(bad) == nil {
			t.Fatal("accepted", bad)
		}
	}
	if err := send(map[string]any{"spider.calm.low": nil, "bek.pan.to": 235.}); err != nil || len(tuningOf(f.Config)) != 0 {
		t.Fatal("defaults should not be stored", err, f.Config["showTuning"])
	}
}
