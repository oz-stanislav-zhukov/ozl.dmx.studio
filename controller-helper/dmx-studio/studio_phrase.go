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
	p.soft = fr.cue.section == "break" || fr.quietPlace() || fr.cue.section == "groove" && p.bass < math.Max(fr.tune.at("mode.calm.bass"), fr.tune.at("mode.calm.voice")*fr.mid)/100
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
