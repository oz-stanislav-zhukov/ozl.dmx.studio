package dmxstudio

import (
	"math"
	"math/rand/v2"
)

// A024–A027 illuminate one lens. White gets its own cue.
var studioHues = [...][3]float64{
	{255, 0, 0}, {255, 215, 0}, {0, 255, 0}, {0, 0, 255}, {165, 0, 255},
}

const hueWhite = len(studioHues)

func (r *liveResponse) updateHue(fr *showFrame, first bool, dt float64) {
	// Keep color choices independent of the motor and Spider event stream.
	if first {
		r.colorNoise = *rand.NewPCG(r.event, 23)
		r.untilWhite = int(fr.tune.at("bek.color.white")) + int(r.colorNoise.Uint64()%4)
	}
	soft := fr.look.soft
	punch := !soft && r.attack && (fr.look.section != "" || fr.cue.section == "drop")
	change := r.change && r.colorAge >= .45 && (r.flux > .025 || r.colorAge > 1.35)
	fade := fr.tune.at("bek.color.fade")
	if soft {
		// Give a vocal fade time to finish even with frequent consonants.
		hold := math.Max(fr.tune.at("bek.color.hold"), fade)
		change = r.colorAge >= hold && (r.change || r.colorAge >= hold+1.6-.9*r.body)
	} else if punch {
		change = r.colorAge >= fr.tune.at("bek.color.gap")/1000
	}
	if first || change {
		draw := r.colorNoise.Uint64() ^ r.event
		next := int(draw % uint64(hueWhite))
		if !first && r.untilWhite == 0 && fr.white > 0 && fr.tune.at("bek.color.white") > 0 {
			next = hueWhite
			r.untilWhite = int(fr.tune.at("bek.color.white")) + int((draw>>8)%4)
		} else {
			if !first && next == r.hue {
				next = (next + 1 + int((draw>>16)%uint64(hueWhite-1))) % hueWhite
			}
			r.untilWhite = max(0, r.untilWhite-1)
		}
		r.previous, r.hue, r.mix, r.colorAge = r.hue, next, 0, 0
	}
	switch {
	case first || punch:
		r.mix = 1
	case soft:
		r.mix = unit(r.mix + dt/fade)
	default:
		r.mix = unit(r.mix + dt/.36)
	}
}

func (r *liveResponse) color() ([3]float64, float64) {
	if r.previous == hueWhite || r.hue == hueWhite {
		// Fade through black so W never desaturates the RGB beam.
		index, t := r.previous, 1-2*r.mix
		if r.mix >= .5 {
			index, t = r.hue, 2*r.mix-1
		}
		if index == hueWhite {
			return [3]float64{}, smooth01(t)
		}
		return scoreBlendRGB([3]float64{}, studioHues[index], smooth01(t)), 0
	}
	return scoreBlendRGB(studioHues[r.previous], studioHues[r.hue], smooth01(r.mix)), 0
}
