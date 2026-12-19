package dmxstudio

import "math"

// Sample once per frame so both fixtures share the same musical envelope.
type phraseLook struct {
	section                                   string
	soft                                      bool
	beats, age, energy, bass, build, entrance float64
}

func (p *phraseLook) tick(fr *showFrame, beats float64) phraseLook {
	if p.section == "" || beats < p.beats-.1 || beats-p.beats > 1 {
		*p = phraseLook{energy: fr.energy, bass: fr.bass}
	}
	p.energy = approach(p.energy, fr.energy, fr.dt, .55)
	p.bass = approach(p.bass, fr.bass, fr.dt, .6)
	p.beats = beats
	p.soft = fr.cue.section == "break" || fr.trackRank >= 0 && fr.trackRank < overviewSoft || fr.cue.section == "groove" && p.bass < math.Max(.12, .5*fr.mid)
	if p.section != fr.cue.section {
		p.age = 0
		p.section = fr.cue.section
	} else {
		p.age += fr.cue.advance
	}
	p.build, p.entrance = 0, 0
	switch p.section {
	case "build":
		p.build = smooth01(p.age / 12)
	case "drop":
		p.entrance = 1 - smooth01(p.age/.5)
	}
	return *p
}

func (p phraseLook) color(bank int, base [3]float64) [3]float64 {
	switch {
	case p.soft:
		// Alternate between neighbouring hues over eight beats.
		mix := .5 - .5*math.Cos(math.Pi*p.beats/8)
		if bank == 1 {
			return [3]float64{252 - 51*mix, 119 - 45*mix, 70 + 84*mix}
		}
		return [3]float64{72 + 94*mix, 158 - 61*mix, 234 - 17*mix}
	case p.section == "build":
		return scoreBlendRGB(studioHuePalettes[hueViolet][bank], studioHuePalettes[hueEmber][bank], p.build)
	case p.section == "drop":
		route := [...]int{hueLagoon, hueEmber, hueViolet, hueGreen}
		return studioHuePalettes[route[positiveIndex(int(math.Floor(p.beats/4)), 4)]][bank]
	}
	return base
}
