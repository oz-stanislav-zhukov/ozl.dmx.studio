package dmxstudio

import (
	"math"
	"math/rand/v2"
	"slices"

	"github.com/Cd1s/EngineX-OS/docs/mods/src/modkit"
)

// The owner may hold one light look on a fixture instead of letting the music
// choose. Only light and BEK rotation speed follow it: leg and pan moves,
// lasers and the yellow strobe keep their own rules and opt-ins. The hold lives
// in memory; Stop and a patch edit drop it.
const (
	lookWaveSame  = "waveSame"  // both legs run the same way
	lookWaveMatch = "waveMatch" // colour to colour, so the legs run apart
	lookFade      = .35
)

type lookHold struct {
	name       string
	mix, phase float64
	match      float64 // 0 same way, 1 colour to colour
	matched    bool
	noise      rand.PCG
	drive      spiderDriveState
}

// availableLooks lists what the applied show can really play on this fixture.
func (f *Feature) availableLooks(fx map[string]any) []string {
	c := f.Config
	if !studioOwnsLights(c) || c["showProgram"] != "music" || c["showStyle"] != "energetic" || c["musicMode"] == "off" || c["musicMode"] == "beat" {
		return []string{}
	}
	switch scoreFamily(pyStr(fx["profile"])) {
	case scoreSpider:
		out := []string{"calm", lookWaveSame, lookWaveMatch, "wave", "groove"}
		if c["showLEDStrobe"] == true {
			out = append(out, "drive")
		}
		return out
	case scoreHead:
		return []string{"calm", "build", "drop"}
	}
	return []string{}
}

func (f *Feature) holdLook(key manualFixture, fx map[string]any, raw any) error {
	if raw == nil {
		delete(f.manual.looks, key)
		return nil
	}
	name, _ := raw.(string)
	if !f.Running {
		return modkit.Bad("output is stopped")
	}
	if !slices.Contains(f.availableLooks(fx), name) {
		return modkit.Bad("this look is unavailable in the applied show")
	}
	if f.manual.looks == nil {
		f.manual.looks = map[manualFixture]*lookHold{}
	}
	if old := f.manual.looks[key]; old != nil && old.name == name {
		return nil
	}
	h := &lookHold{name: name, noise: *rand.NewPCG(uint64(1000*f.now()), 5)}
	h.matched = h.draw(tuningOf(f.Config))
	if h.matched {
		h.match = 1
	}
	h.drive.tune = tuningOf(f.Config)
	h.drive.cancel()
	f.manual.looks[key] = h
	return nil
}

func (h *lookHold) draw(t tuning) bool {
	switch h.name {
	case lookWaveSame:
		return false
	case lookWaveMatch:
		return true
	}
	return float64(h.noise.Uint64()%100) < t.at("spider.wave.match")
}

func (h *lookHold) quietWave() string {
	switch h.name {
	case "calm":
		return "spider.calm"
	case "wave", lookWaveSame, lookWaveMatch:
		return "spider.wave"
	}
	return ""
}

func (f *Feature) heldLook(fx map[string]any) *lookHold {
	h := f.manual.looks[manualTarget(fx)]
	if h == nil || !slices.Contains(f.availableLooks(fx), h.name) {
		return nil
	}
	return h
}

// lookFrame is the frame this fixture's light reads: the music stays real,
// only the chosen section is replaced.
func (f *Feature) lookFrame(fr *showFrame, fx map[string]any) *showFrame {
	h := f.heldLook(fx)
	if h == nil || !fr.studio {
		return fr
	}
	own := *fr
	own.look.entrance = 0
	if scoreFamily(pyStr(fx["profile"])) == scoreSpider {
		own.spiderDrive = spiderDriveCue{}
		own.look.soft, own.look.section, own.cue.section = false, "groove", "groove"
		if h.name == "drive" {
			own.look.section, own.cue.section = "drop", "drop"
			h.drive.tune = fr.tune
			own.spiderDrive = h.drive.tick(fr.dt, fr.fresh && f.Running, "drop", fr.response)
		}
		return &own
	}
	own.section = h.name
	if h.name == "calm" {
		own.section = "soft"
		own.look.soft, own.look.section, own.cue.section = true, "groove", "groove"
		own.spiderDrive = spiderDriveCue{}
		return &own
	}
	own.look.soft, own.look.section, own.cue.section = false, h.name, h.name
	if h.name == "build" {
		own.look.build = 1
		own.spiderDrive = spiderDriveCue{}
	}
	return &own
}

// A held wave runs on its own clock, so it also plays while the deck is paused.
func (f *Feature) renderHeldWave(fr *showFrame, c map[string]any, fx map[string]any, out map[string]int) {
	h := f.heldLook(fx)
	if h == nil || h.quietWave() == "" || scoreFamily(pyStr(fx["profile"])) != scoreSpider {
		return
	}
	look := h.quietWave()
	body, energy := 0., .6
	if fr.fresh {
		body, energy = fr.response.body, math.Max(energy, fr.look.energy)
	}
	dt := math.Min(.1, fr.dt)
	h.mix = math.Min(1, h.mix+dt/lookFade)
	h.phase += dt * fr.tune.at(look+".speed") * (1 + .86*body)
	if h.phase >= 1 {
		h.phase -= math.Floor(h.phase)
		h.matched = h.draw(fr.tune)
	}
	want := 0.
	if h.matched {
		want = 1
	}
	h.match = slewTo(h.match, want, 2*dt)
	level := math.Min(1, (.28+.46*energy)*fr.tune.at("spider.light.calm")/100)
	master := clamp255(num(c["intensity"]) * level)
	out["intensity"] = int(math.Round(float64(out["intensity"])*(1-h.mix) + master*h.mix))
	out["dimmer"] = out["intensity"]
	for i, key := range scoreLedKeys {
		v := fr.tune.waveLevel(look, h.phase, i, h.match)
		out[key] = int(clamp255(float64(out[key])*(1-h.mix) + v*h.mix))
	}
}

// waveLevel is one tuned wave without the other: i is the LED address 0..7,
// the second leg is mounted the other way round.
func (t tuning) waveLevel(look string, phase float64, i int, match float64) float64 {
	same, level := i%4, i%4
	if i > 3 {
		level = 3 - same
	}
	low, high := t.span(look+".low", look+".high")
	at := func(slot int) float64 {
		crest := .5 + .5*math.Cos(2*math.Pi*(phase-float64(slot)/4))
		return low + (high-low)*math.Pow(crest, t.at(look+".sharp"))
	}
	if look == "spider.calm" {
		match = 0
	}
	return at(level)*(1-match) + at(same)*match
}

// nameHeldLooks keeps the "playing now" report honest.
func (f *Feature) nameHeldLooks(patch []map[string]any) {
	for _, fx := range patch {
		h := f.heldLook(fx)
		if h == nil {
			continue
		}
		if f.perf.looks == nil {
			f.perf.looks = map[string]string{}
		}
		name := h.name
		if name == lookWaveSame || name == lookWaveMatch {
			name = "wave"
		}
		family := "bek"
		if scoreFamily(pyStr(fx["profile"])) == scoreSpider {
			family = "spider"
		}
		f.perf.looks[family] = name
	}
}
