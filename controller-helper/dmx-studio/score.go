package dmxstudio

import "math"

// The score only supplies dimmers, RGBW and position targets. Optical gates
// remain in programAccents. Both fixture families share a musical clock but
// take different parts: the Spider articulates the rhythm, the head carries
// the longer arc and its panel answers the body.
func validScoreAudio(s audioSnapshot) bool {
	if !s.Available {
		return false
	}
	for _, v := range [...]float64{s.Level, s.Bass, s.Mid, s.High, s.Hit, s.Response} {
		if math.IsNaN(v) || math.IsInf(v, 0) || v < 0 || v > 1 {
			return false
		}
	}
	return true
}

const (
	scoreOther = iota
	scoreSpider
	scoreHead
)

func scoreFamily(profile string) int {
	switch profile {
	case "LED Mini Spider 15CH Show":
		return scoreSpider
	case "BEKBOES DW-8BLL 18CH":
		return scoreHead
	default:
		return scoreOther
	}
}

// Alternate like fixtures in patch order; a changed patch rebuilds this map.
func scoreBanks(patch []map[string]any) map[[2]int]int {
	banks := make(map[[2]int]int, len(patch))
	var next [3]int
	for _, fx := range patch {
		family := scoreFamily(pyStr(fx["profile"]))
		banks[showKey(fx)] = next[family] % 2
		next[family]++
	}
	return banks
}

type scorePose struct{ pan, tilt, panelPan, panelTilt float64 }

func scoreGeometry(family, scene int, cycle float64) scorePose {
	a := 2 * math.Pi * cycle
	sn, cs := math.Sin(a), math.Cos(a)
	if family == scoreSpider {
		switch scene {
		case 0: // wings open and close together
			return scorePose{pan: .78 * sn, tilt: -.78 * sn}
		case 1: // one wing follows a quarter cycle behind
			return scorePose{pan: .72 * sn, tilt: .72 * cs}
		case 2: // move together with a small separation
			return scorePose{pan: .58*sn + .17*cs, tilt: .58*sn - .17*cs}
		default:
			return scorePose{pan: -.65 * cs, tilt: .65 * cs}
		}
	}
	// The body takes a broad arc, while the panel answers on a different axis.
	switch scene {
	case 0:
		return scorePose{-.68 * sn, .34 * cs, .73 * cs, -.52 * sn}
	case 1:
		return scorePose{-.55 * cs, .44 * sn, -.62 * sn, .53 * cs}
	case 2:
		return scorePose{-.72 * sn, -.26 * sn, .65 * cs, .42 * sn}
	default:
		return scorePose{.54 * cs, -.38 * sn, -.58 * sn, -.55 * cs}
	}
}

func (fr *showFrame) scoredPose(family, bank int) scorePose {
	a := scoreGeometry(family, fr.cue.previousScene, fr.cycle)
	b := scoreGeometry(family, fr.cue.scene, fr.cycle)
	w := fr.cue.shapeMix
	sign := 1 - 2*float64(bank)
	blend := func(x, y float64) float64 { return sign * (x + (y-x)*w) }
	return scorePose{blend(a.pan, b.pan), blend(a.tilt, b.tilt), blend(a.panelPan, b.panelPan), blend(a.panelTilt, b.panelTilt)}
}

func (fr *showFrame) axis(p, v, target, speed, low, high float64, scored bool) (float64, float64) {
	if !scored {
		return motorStep(p, v, target, speed, fr.dt)
	}
	if !fr.fresh {
		return p, 0 // stopped deck / missing audio: hold the last position
	}
	if fr.dt <= 0 {
		return p, v
	}
	// Unlike a static target, an arc can cross the current position while
	// the motor is still decelerating. Never snap its velocity to zero at
	// that crossing. Brake in advance of each configured travel boundary.
	accel := 3 * speed
	railSpeed := func(room float64) float64 {
		guard := accel * fr.dt
		return math.Sqrt(guard*guard+2*accel*math.Max(0, room)) - guard
	}
	desired := math.Max(-speed, math.Min(speed, (target-p)*3))
	if fr.cue.section == "break" {
		desired = 0
	}
	desired = math.Max(-railSpeed(p-low), math.Min(railSpeed(high-p), desired))
	nv := slewTo(v, desired, accel*fr.dt)
	// When an edit narrows the window around a moving fixture, allow a
	// gradual return rather than an immediate jump to the new boundary.
	np := math.Max(math.Min(low, p), math.Min(math.Max(high, p), p+nv*fr.dt))
	return np, nv
}

// Saturated solo or two-primary looks. The second bank has an intentional
// complement; channel caps still apply after all colour calculations.
var scorePalettes = [][2][3]float64{
	{{0, 0, 255}, {0, 167, 226}},   // blue / cyan
	{{255, 0, 0}, {255, 137, 0}},   // red / amber
	{{0, 224, 0}, {190, 0, 255}},   // green / violet
	{{185, 0, 255}, {0, 205, 208}}, // violet / cyan
	{{255, 170, 0}, {255, 0, 0}},   // amber / red
}

// Cross a shared or dominant primary en route to a new palette. An ordinary
// crossfade between some pairs fills all three emitters and goes pastel.
func scoreBlendRGB(a, b [3]float64, w float64) [3]float64 {
	colors, common, oldDominant, dominant := 0, -1, 0, 0
	for i := range a {
		if a[i] > 0 || b[i] > 0 {
			colors++
		}
		if a[i] > 0 && b[i] > 0 {
			common = i
		}
		if a[i] > a[oldDominant] {
			oldDominant = i
		}
		if b[i] > b[dominant] {
			dominant = i
		}
	}
	if colors > 2 {
		if common >= 0 {
			var bridge [3]float64
			bridge[common] = math.Max(a[common], b[common])
			if w < .5 {
				b, w = bridge, smooth01(w*2)
			} else {
				a, w = bridge, smooth01((w-.5)*2)
			}
		} else {
			// Disjoint look: resolve the old pair, cross the two solo
			// primaries, then add the new companion.
			var from, to [3]float64
			from[oldDominant], to[dominant] = a[oldDominant], b[dominant]
			switch {
			case w < .20:
				b, w = from, smooth01(w/.20)
			case w < .68:
				a, b, w = from, to, smooth01((w-.20)/.48)
			default:
				a, w = to, smooth01((w-.68)/.32)
			}
		}
	}
	return [3]float64{a[0] + (b[0]-a[0])*w, a[1] + (b[1]-a[1])*w, a[2] + (b[2]-a[2])*w}
}

// Eight numbered Spider slots. Advance to the next target on an actual
// attack; the falling edge overlaps the previous group. Physical colours
// of the individual emitters are not assumed.
func scoredSlot(tone, slot, step, bank int) float64 {
	if bank != 0 {
		slot = 7 - slot
	}
	switch tone {
	case toneRise:
		if min(slot, 7-slot) == positiveIndex(step, 4) {
			return 1
		}
		return .18
	case toneDrop:
		if slot/4 == positiveIndex(step, 2) {
			return .96
		}
		return .16
	case toneBass:
		if slot%4 == positiveIndex(step, 4) {
			return 1
		}
		return .13
	case toneBright:
		step *= 3
	}
	dist := positiveIndex(slot-step, 8)
	dist = min(dist, 8-dist)
	return [...]float64{1, .62, .32, .16, .12}[dist]
}

var scoreLedKeys = [...]string{"led1", "led2", "led3", "led4", "led5", "led6", "led7", "led8"}

func (fr *showFrame) scoreLight(c map[string]any, out map[string]int, family, bank int, ledAccent bool) {
	if !fr.fresh {
		for _, key := range [...]string{"intensity", "dimmer", "red", "green", "blue", "white"} {
			out[key] = 0
		}
		for _, key := range scoreLedKeys {
			out[key] = 0
		}
		return
	}
	if family == scoreOther {
		return
	}
	strength := unit(num(c["showAccent"]))
	switch fr.style {
	case "ambient":
		strength *= .48
	case "balanced":
		strength *= .82
	}
	base, lift := .53, .27
	switch fr.cue.section {
	case "break":
		base, lift = .23, .025
	case "build":
		base, lift = .63, .23
	case "drop":
		base, lift = .71, .24
	}
	// Deliberate, bounded LED accent only for a live output and the existing
	// explicit LED opt-in. No dimmer chop between hits, no hardware strobe.
	flash := 0.0
	punch := 0.0
	if ledAccent && studioOwnsLights(c) && fr.style == "energetic" {
		// Replace that style's common boost with a single ordinary-light bank.
		punch = fr.ledPunch.forBank(family, bank)
	} else if ledAccent {
		flashStrength := strength
		if studioOwnsLights(c) {
			// Preserve the previous Studio ceiling for the pre-existing
			// optional LED pulse, independent of the new smooth envelope.
			flashStrength = unit(num(c["showAccent"])) * .82
		}
		flash = .15 * flashStrength * fr.cue.flash
	}
	pulse := fr.cue.pulse
	brightness := base + lift*strength*pulse
	if studioOwnsLights(c) {
		pulse = fr.cue.studioPulse
		brightness = fr.cue.studioBase + fr.studioLightLift(strength)
	}
	level := math.Min(1, brightness*(.62+.38*fr.energy)+flash)
	switch {
	case fr.look.soft:
		level = .28 + .46*fr.look.energy
		pulse = 0
	case fr.look.section == "build":
		level = math.Min(1, .48+.27*fr.look.build+.21*strength*pulse)
	case fr.look.section == "drop":
		level += (1 - level) * strength * fr.look.entrance
	}
	level = math.Min(1, level*fr.tune.at(tunedLight(family, fr.look.soft))/100)
	if punch > 0 {
		level = studioLEDPunchLift(level, strength, punch)
	}
	if family == scoreHead && fr.spiderDrive.darkBEK && ledAccent && fr.studio {
		// Only the ordinary RGBW emitters and their master. No motor,
		// dedicated yellow, laser or macro channel is part of this cut.
		out["dimmer"], out["intensity"] = 0, 0
		out["red"], out["green"], out["blue"], out["white"] = 0, 0, 0, 0
		return
	}
	if fr.spiderDrive.active && fr.cue.section == "drop" && fr.style == "energetic" && fr.studio {
		// The two banks share one clock. Keep the Spider master open so its
		// individual emitters carry the pattern. Chop BEK via its dimmer only.
		target := 1.
		if family == scoreHead {
			low := fr.tune.at("bek.light.strobeLow") / 100
			target = low + (1-low)*fr.spiderDrive.level
		}
		level += strength * (target - level)
	}
	out["dimmer"] = int(clamp255(num(c["intensity"]) * level))
	out["intensity"] = out["dimmer"]
	if family == scoreSpider {
		for i, key := range scoreLedKeys {
			// The second four-emitter leg faces the other way. Mirror only
			// automatic accents, leaving raw DMX addresses and manual LEDs intact.
			accentSlot := [...]int{0, 1, 2, 3, 7, 6, 5, 4}[i]
			v := .2
			if fr.cue.section != "break" {
				previous := scoredSlot(fr.cue.tone, i, fr.cue.previousStep, bank)
				current := scoredSlot(fr.cue.tone, i, fr.cue.step, bank)
				v = previous + (current-previous)*fr.cue.stepMix
				if fr.cue.reply != 0 || fr.cue.previousReply != 0 {
					otherPrev := scoredSlot(fr.cue.tone, i, fr.cue.previousStep, 1-bank)
					otherNow := scoredSlot(fr.cue.tone, i, fr.cue.step, 1-bank)
					other := otherPrev + (otherNow-otherPrev)*fr.cue.stepMix
					bankMix := float64(fr.cue.previousReply) + float64(fr.cue.reply-fr.cue.previousReply)*fr.cue.colorMix
					v += (other - v) * bankMix
				}
			}
			level := 255 * v * (.81 + .19*strength*pulse)
			if fr.look.soft {
				level = fr.tune.quietLevel(fr.response.softPhase, i, fr.response.softMatch)
			} else if fr.spiderDrive.active {
				// Beat strobe from ordinary LED dimmers only; the score's
				// pattern still shapes which LEDs read brighter.
				level = math.Round(255 * fr.spiderDrive.led(accentSlot))
			} else if fr.look.section != "" {
				level = 2.55 * (fr.tune.at("spider.groove.low") + fr.tune.at("spider.groove.music")*fr.response.leds[i] +
					fr.tune.at("spider.groove.hit")*pulse*strength)
				if punch > 0 && accentSlot%4 == fr.ledPunch.pair {
					level = 255 * studioLEDPunchLift(level/255, strength, punch)
				}
			} else if punch > 0 && accentSlot%4 == fr.ledPunch.pair {
				level = 255 * studioLEDPunchLift(level/255, strength, punch)
			}
			out[key] = int(clamp255(level))
		}
		return
	}
	var rgb [3]float64
	var white float64
	if fr.look.section != "" {
		rgb, white = fr.response.color()
	} else {
		previous := scorePalettes[fr.cue.previousTone][bank^fr.cue.previousReply]
		current := scorePalettes[fr.cue.tone][bank^fr.cue.reply]
		rgb = scoreBlendRGB(previous, current, fr.cue.colorMix)
		warm := math.Min(1, fr.cue.gold*strength*1.4)
		rgb = scoreBlendRGB(rgb, [3]float64{255, 173, 0}, warm)
		white = (.015 + .085*pulse*strength) * (1 - warm)
	}
	for i, key := range [...]string{"red", "green", "blue"} {
		out[key] = int(clamp255(rgb[i] * num(c[key]) / 255))
	}
	out["white"] = int(clamp255(fr.white * white))
}
