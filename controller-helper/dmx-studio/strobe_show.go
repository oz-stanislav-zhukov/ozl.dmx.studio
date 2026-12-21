package dmxstudio

import "math"

// The RGB strobe has its own knobs and its own sensitivity (owner's request
// 2026-12-21): it fires on a bass hit of its own threshold, not on the other
// fixtures' gates, and it stays dark between bursts unless told otherwise.
// Nothing fires unless the owner armed it (showStrobe) and output runs.
type strobeState struct {
	until, last float64
	above, on   bool
}

func (f *Feature) strobeFrame(fr *showFrame, c map[string]any, now float64) {
	s, t := &f.perf.strobe, fr.tune
	s.on = false
	armed, _ := c["showStrobe"].(bool)
	if !fr.music || !fr.fresh || !f.Running || !armed {
		s.until, s.above = 0, false
		return
	}
	stage, threshold := fr.director.Stage, t.at("strobe.hit.bass")/100
	share := 0.0
	switch stage {
	case "drop":
		share = 1
	case "build":
		share = t.at("strobe.when.build") / 100
	}
	// A rising edge over the threshold is one hit; it must fall back a little
	// before the next one counts.
	hit := !s.above && fr.bass >= threshold
	if fr.bass >= threshold {
		s.above = true
	} else if fr.bass < threshold*.8 {
		s.above = false
	}
	if hit && share > 0 && now-s.last >= t.at("strobe.hit.gap")/1000 {
		s.last = now
		s.until = now + share*t.at("strobe.hit.time")/1000
	}
	if share == 0 {
		s.until = 0
	}
	s.on = now < s.until
}

// strobeValues sets the strobe fixture's own level and speed; the colour
// follows the show.
func (f *Feature) strobeValues(fr *showFrame, c, fx map[string]any, src map[string]int) map[string]int {
	// With the strobe switch off the fixture keeps the ordinary show light.
	if armed, _ := c["showStrobe"].(bool); fr == nil || !fr.music || !armed || pyStr(fx["profile"]) != strobeProfile {
		return src
	}
	out := make(map[string]int, len(src))
	for k, v := range src {
		out[k] = v
	}
	s, t := &f.perf.strobe, fr.tune
	level, speed := t.at("strobe.light.idle"), 0
	if s.on {
		level, speed = t.at("strobe.light.burst"), int(num(c["showStrobeSpeed"]))
	}
	out["intensity"] = int(math.Round(clamp255(num(studioAutoValue(c, "intensity")) * level / 100)))
	out["dimmer"], out["strobe"] = out["intensity"], speed
	return out
}
