package dmxstudio

import "math"

// Studio's normal RGBW/dimmer response is driven only by the score's
// corroborated audio attacks. It does not schedule or drive optical strobe
// or laser channels. A repeated attack recharges a smooth envelope instead
// of chopping a lit fixture down to zero.
type studioDynamics struct {
	drive, peak, pulse, base float64
}

func (d *studioDynamics) update(section string, onset, audible bool, weight, dt float64) {
	if !audible {
		*d = studioDynamics{}
		return
	}
	dt = math.Max(0, math.Min(1/frameRate, dt))
	d.drive *= math.Exp(-dt / 2.2)
	d.peak *= math.Exp(-dt / .19)
	if onset {
		d.drive = math.Min(1, d.drive+.24*weight)
		d.peak = math.Max(d.peak, weight)
	}
	d.pulse = approach(d.pulse, d.peak, dt, .065)

	target := .28 + .28*d.drive
	switch section {
	case "break":
		target = .16
	case "build":
		target = .51 + .10*d.drive
	case "drop":
		target = .76
	}
	d.base = approach(d.base, target, dt, .28)
}

func (fr *showFrame) studioLightLift(strength float64) float64 {
	lift := .43
	switch fr.cue.section {
	case "break":
		return 0
	case "build":
		lift = .29
	case "drop":
		lift = .35
	}
	if fr.style == "energetic" {
		// A stronger rounded LED accent, not a new flash source. Its
		// envelope and the existing physical master limit are untouched.
		lift = min(.61, lift*1.4)
	}
	return lift * strength * fr.cue.studioPulse
}

func (fr *showFrame) studioSweepReach() float64 {
	switch fr.cue.section {
	case "drop":
		return 1
	case "build":
		return .87
	default:
		// Keep groove arcs plainly visible at higher BPM. Selecting a
		// wider reach at a drop never expands the 1.2.3 hard envelope.
		return .76
	}
}
