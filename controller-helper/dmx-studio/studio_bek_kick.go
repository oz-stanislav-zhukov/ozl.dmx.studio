package dmxstudio

import "math"

// bekKick counts separate kick drums for the rotation speed. A kick falls
// away before the next one; a long bass note or a voice keeps ringing.
// Every limit starts switched off, so an untouched show turns as before.
type bekKick struct {
	count            int
	age, peak, floor float64
	fall             float64
}

const bekKickMissOff = 16

func (k *bekKick) tick(fr *showFrame) {
	bpm := fr.bpm
	if !(bpm >= 30 && bpm <= 300) {
		bpm = 120
	}
	k.age += fr.dt * bpm / 60
	if !fr.fresh || k.age > 2.25 {
		k.count = 0
	}
	if fr.director.Kick {
		// peak and floor belong to the hit before this one.
		k.fall = 0
		if k.peak > 0 {
			k.fall = unit(1 - k.floor/k.peak)
		}
		if k.count > 0 && k.fall < fr.tune.at("bek.kick.tail")/100 {
			k.count = 0
		}
		k.count, k.age = min(16, k.count+1), 0
		k.peak, k.floor = fr.bass, fr.bass
		return
	}
	if fr.bass > k.peak && k.age < .25 {
		k.peak, k.floor = fr.bass, fr.bass
	}
	k.floor = math.Min(k.floor, fr.bass)
}

// spinSection is the section the rotation follows: a drop needs its kicks.
func (fr *showFrame) spinSection() string {
	section := fr.driveSection()
	// A look held by hand is never second-guessed.
	if section != "drop" || fr.section != "" {
		return section
	}
	need, miss := int(math.Round(fr.tune.at("bek.kick.hits"))), fr.tune.at("bek.kick.miss")
	if fr.kick.count < need || miss < bekKickMissOff && fr.kick.age > miss {
		return "build"
	}
	return section
}
