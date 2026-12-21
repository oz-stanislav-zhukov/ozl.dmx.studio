package dmxstudio

import "math"

// The RGB strobe has its own knobs and its own sensitivity (owner's request
// 2026-12-21): it fires on a bass hit of its own threshold, not on the other
// fixtures' gates. In the music show it glows faintly in the show colour and
// swells on each bass hit (owner: "почти не светит, на басах ярче, но не на
// всю"); only its brightness moves. The strobe channel itself runs only when
// the owner armed it (showStrobe), in drops and builds.
type strobeState struct {
	until, last float64
	pulse       float64 // time of the last bass hit
	level       float64 // brightness now, % of the show intensity
	above, on   bool
}

// strobeFrame reads the bass once per frame.
func (f *Feature) strobeFrame(fr *showFrame, c map[string]any, now float64) {
	s, t := &f.perf.strobe, fr.tune
	s.on = false
	idle := t.at("strobe.light.idle")
	s.level = idle
	if !fr.music || !fr.fresh || !f.Running {
		s.until, s.above = 0, false
		return
	}
	threshold := t.at("strobe.hit.bass") / 100
	// A rising edge over the threshold is one hit; it must fall back a little
	// before the next one counts.
	hit := !s.above && fr.bass >= threshold
	if fr.bass >= threshold {
		s.above = true
	} else if fr.bass < threshold*.8 {
		s.above = false
	}
	if hit && now-s.pulse >= .15 {
		s.pulse = now
	}
	if fade := t.at("strobe.light.fade") / 1000; fade > 0 && now >= s.pulse && now-s.pulse < fade {
		k := 1 - (now-s.pulse)/fade
		s.level = idle + (math.Max(idle, t.at("strobe.light.hit"))-idle)*k*k
	}
	armed, _ := c["showStrobe"].(bool)
	share := 0.0
	switch fr.director.Stage {
	case "drop":
		share = 1
	case "build":
		share = t.at("strobe.when.build") / 100
	}
	if !armed || share == 0 {
		s.until = 0
		return
	}
	if hit && now-s.last >= t.at("strobe.hit.gap")/1000 {
		s.last = now
		s.until = now + share*t.at("strobe.hit.time")/1000
	}
	s.on = now < s.until
}

// strobeValues sets the strobe fixture's own level and speed; the colour
// follows the show at full saturation.
func (f *Feature) strobeValues(fr *showFrame, c, fx map[string]any, src map[string]int) map[string]int {
	if fr == nil || !fr.music || pyStr(fx["profile"]) != strobeProfile {
		return src
	}
	out := make(map[string]int, len(src))
	for k, v := range src {
		out[k] = v
	}
	strobeColour(out)
	s, t := &f.perf.strobe, fr.tune
	level, speed := s.level, 0
	if s.on {
		level, speed = math.Max(level, t.at("strobe.light.burst")), int(num(c["showStrobeSpeed"]))
	}
	out["intensity"] = int(math.Round(clamp255(num(studioAutoValue(c, "intensity")) * level / 100)))
	out["dimmer"], out["strobe"] = out["intensity"], speed
	return out
}

// strobeColour: one wide RGB lens mixes a pastel show colour into near white,
// so the strobe gets the same hue at full saturation (the weakest channel
// goes to zero, the strongest keeps its level). Grey and white stay as they are.
func strobeColour(v map[string]int) {
	r, g, b := v["red"], v["green"], v["blue"]
	lo, hi := min(r, g, b), max(r, g, b)
	if hi <= lo {
		return
	}
	scale := float64(hi) / float64(hi-lo)
	for _, k := range []string{"red", "green", "blue"} {
		v[k] = int(math.Round(float64(v[k]-lo) * scale))
	}
}
