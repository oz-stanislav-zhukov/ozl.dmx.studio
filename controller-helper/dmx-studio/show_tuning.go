package dmxstudio

import (
	"math"
	"path/filepath"

	"github.com/Cd1s/EngineX-OS/docs/mods/src/modkit"
)

// Every look of the automatic show that the owner can adjust from Studio. The
// table is the only source of defaults and limits; Studio draws its controls
// from it. Only values that differ from the default are stored (showTuning).
// Pan 235, opt-ins for lasers and strobes and all channel caps stay outside.
type tuningSpec struct {
	Key  string  `json:"key"`
	Def  float64 `json:"def"`
	Min  float64 `json:"min"`
	Max  float64 `json:"max"`
	Step float64 `json:"step"`
	Unit string  `json:"unit"`
}

var tuningSpecs = []tuningSpec{
	// First quiet look: a broad wave that never goes dark.
	{"spider.calm.low", 50, 0, 255, 1, "dmx"},
	{"spider.calm.high", 220, 0, 255, 1, "dmx"},
	{"spider.calm.sharp", 1, .5, 6, .1, ""},
	{"spider.calm.speed", .28, .05, 2, .01, "hz"},
	{"spider.calm.cycles", 2, 0, 16, 1, "n"},
	// Second quiet look: a narrow crest on a near-black bed.
	{"spider.wave.low", 2, 0, 255, 1, "dmx"},
	{"spider.wave.high", 255, 0, 255, 1, "dmx"},
	{"spider.wave.sharp", 3, .5, 6, .1, ""},
	{"spider.wave.speed", .28, .05, 2, .01, "hz"},
	{"spider.wave.cycles", 4, 0, 16, 1, "n"},
	// How often a wave runs colour to colour: the legs stand head to tail, so
	// equal colours mean opposite directions.
	{"spider.wave.match", 50, 0, 100, 5, "%"},
	{"spider.groove.low", 22, 0, 100, 1, "%"},
	{"spider.groove.music", 56, 0, 100, 1, "%"},
	{"spider.groove.hit", 17, 0, 100, 1, "%"},
	{"spider.drive.low", 50, 0, 255, 1, "dmx"},
	{"spider.drive.gap", 140, 100, 1000, 10, "ms"},
	{"spider.drive.min", 75, 20, 500, 5, "ms"},
	{"spider.drive.max", 145, 20, 500, 5, "ms"},
	{"spider.drive.fade", 85, 20, 1000, 5, "ms"},
	{"spider.move.reach", 90, 0, 120, 1, "dmx"},
	{"spider.move.speed", 205, 20, 400, 5, "dmx/s"},
	{"spider.move.calmReach", 56, 5, 100, 1, "%"},
	{"spider.move.calmTime", 1.35, .5, 10, .05, "s"},
	{"spider.light.calm", 100, 0, 200, 5, "%"},
	{"spider.light.drive", 100, 0, 200, 5, "%"},

	{"bek.color.fade", 1.8, .1, 10, .1, "s"},
	{"bek.color.hold", 2.4, .2, 20, .1, "s"},
	{"bek.color.gap", 140, 100, 2000, 10, "ms"},
	{"bek.color.white", 5, 0, 30, 1, "n"},
	{"bek.pan.waitMin", 2, .5, 30, .5, "s"},
	{"bek.pan.waitMax", 7, .5, 30, .5, "s"},
	{"bek.pan.stepMin", 25, 1, 200, 1, "dmx"},
	{"bek.pan.stepMax", 35, 1, 200, 1, "dmx"},
	{"bek.pan.from", 0, 0, 235, 1, "dmx"},
	{"bek.pan.to", 235, 0, 235, 1, "dmx"},
	{"bek.head.calm", 9, 0, 96, 1, "%"},
	{"bek.head.build", 35, 0, 96, 1, "%"},
	{"bek.head.drop", 72, 0, 96, 1, "%"},
	{"bek.panel.calm", 9, 0, 96, 1, "%"},
	{"bek.panel.build", 35, 0, 96, 1, "%"},
	{"bek.panel.drop", 72, 0, 96, 1, "%"},
	{"bek.spin.holdMin", 1, .2, 30, .1, "s"},
	{"bek.spin.holdMax", 3, .2, 30, .1, "s"},
	{"bek.spin.reverse", 20, 0, 100, 5, "%"},
	{"bek.light.calm", 100, 0, 200, 5, "%"},
	{"bek.light.drive", 100, 0, 200, 5, "%"},
	{"bek.light.strobeLow", 12, 0, 100, 1, "%"},
}

var tuningByKey = func() map[string]tuningSpec {
	m := make(map[string]tuningSpec, len(tuningSpecs))
	for _, s := range tuningSpecs {
		m[s.Key] = s
	}
	return m
}()

// tuning holds the owner's changes; a missing key means the default.
type tuning map[string]any

func (t tuning) at(key string) float64 {
	if v, ok := t[key]; ok {
		return num(v)
	}
	return tuningByKey[key].Def
}

// span reads a min/max pair in either order.
func (t tuning) span(a, b string) (float64, float64) {
	x, y := t.at(a), t.at(b)
	return math.Min(x, y), math.Max(x, y)
}

func tuningOf(c map[string]any) tuning {
	m, _ := c["showTuning"].(map[string]any)
	return m
}

// A stored or imported show may come from another version: keep what is
// known, bring it inside the limits and drop the rest.
func cleanTuning(raw any) (map[string]any, error) {
	if raw == nil {
		return map[string]any{}, nil
	}
	in, ok := raw.(map[string]any)
	if !ok {
		return nil, modkit.Bad("showTuning must be an object")
	}
	out := map[string]any{}
	for key, value := range in {
		spec, known := tuningByKey[key]
		n, isNumber := modkit.Float(value)
		if !known || !isNumber || math.IsNaN(n) || math.IsInf(n, 0) {
			continue
		}
		if n = math.Max(spec.Min, math.Min(spec.Max, n)); n != spec.Def {
			out[key] = n
		}
	}
	return out, nil
}

// tuneAction changes only the listed values, live. null restores a default.
func (f *Feature) tuneAction(req map[string]any) (any, error) {
	values, ok := req["values"].(map[string]any)
	if !ok || len(values) == 0 || len(values) > len(tuningSpecs) {
		return nil, modkit.Bad("values must be an object")
	}
	next := map[string]any{}
	for k, v := range tuningOf(f.Config) {
		next[k] = v
	}
	for key, value := range values {
		spec, known := tuningByKey[key]
		if !known {
			return nil, modkit.Bad("unknown show setting %s", key)
		}
		if value == nil {
			delete(next, key)
			continue
		}
		n, err := modkit.Number(value, spec.Min, spec.Max)
		if err != nil {
			return nil, err
		}
		next[key] = n
	}
	next, err := cleanTuning(next)
	if err != nil {
		return nil, err
	}
	saved := map[string]any{}
	for k, v := range f.Config {
		saved[k] = v
	}
	saved["showTuning"], saved["smokeArmed"] = next, false
	if err := modkit.SaveJSON(filepath.Join(f.state, "show.json"), saved); err != nil {
		return nil, err
	}
	f.Config["showTuning"] = next
	return f.statusLocked(), nil
}

// Quiet Spider light alternates two waves, each for a whole number of passes.
// phase counts passes; the weight crosses between the looks at their borders.
func (t tuning) quietCycles() (wave, calm float64) {
	wave, calm = math.Round(t.at("spider.wave.cycles")), math.Round(t.at("spider.calm.cycles"))
	if wave+calm == 0 {
		calm = 1
	}
	return
}

func (t tuning) quietWave(phase float64) float64 {
	wave, calm := t.quietCycles()
	switch {
	case wave == 0:
		return 0
	case calm == 0:
		return 1
	}
	return smooth01(unit(3 * math.Min(phase, wave-phase)))
}

func (t tuning) quietAdvance(phase, dt, body float64) float64 {
	wave, calm := t.quietCycles()
	look := "spider.calm.speed"
	if phase < wave {
		look = "spider.wave.speed"
	}
	// Music may nearly double the pace.
	return math.Mod(phase+dt*t.at(look)*(1+.86*body), wave+calm)
}

// i is the LED address 0..7. Both legs carry the same colour order, but the
// second one is mounted the other way round.
func (t tuning) quietLevel(phase float64, i int, match float64) float64 {
	crest := func(slot int) float64 { return .5 + .5*math.Cos(2*math.Pi*(phase-float64(slot)/4)) }
	same := i % 4 // by colour
	level := same // by height
	if i > 3 {
		level = 3 - same
	}
	look := func(name string, crest float64) float64 {
		low, high := t.span(name+".low", name+".high")
		return low + (high-low)*math.Pow(crest, t.at(name+".sharp"))
	}
	w := t.quietWave(phase)
	if w == 0 {
		return look("spider.calm", crest(level))
	}
	wave := look("spider.wave", crest(level))*(1-match) + look("spider.wave", crest(same))*match
	return look("spider.calm", crest(level))*(1-w) + wave*w
}

func tunedLight(family int, soft bool) string {
	switch {
	case family == scoreSpider && soft:
		return "spider.light.calm"
	case family == scoreSpider:
		return "spider.light.drive"
	case soft:
		return "bek.light.calm"
	}
	return "bek.light.drive"
}

// looks names the part of the table that drives each family in this frame.
func (fr *showFrame) looks() map[string]string {
	if !fr.studio || !fr.fresh {
		return nil
	}
	spider, bek := "groove", fr.driveSection()
	switch {
	case fr.look.soft && fr.tune.quietWave(fr.response.softPhase) >= .5:
		spider = "wave"
	case fr.look.soft:
		spider = "calm"
	case fr.spiderDrive.active:
		spider = "drive"
	}
	if bek == "soft" {
		bek = "calm"
	}
	return map[string]string{"spider": spider, "bek": bek}
}
