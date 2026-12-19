package dmxstudio

import (
	"math"
	"math/rand/v2"
)

// All fixtures read the same audio event. Only the audio stream advances
// the variation source, never the render order, BPM or optical switches.
type liveResponse struct {
	ready, attack, change, laser                    bool
	level, bass, air, body, flux, elapsed, colorAge float64
	bands                                           [8]float64
	leds                                            [8]float64
	noise                                           rand.PCG
	event                                           uint64
	hue, previous                                   int
	mix                                             float64
	mask                                            uint8
	laserSide                                       int
}

func (r *liveResponse) update(fr *showFrame, a audioSnapshot) {
	dt := math.Min(.1, fr.dt)
	first := !r.ready
	if first {
		*r = liveResponse{ready: true, level: a.Level, bass: a.Bass, body: a.Mid, air: a.High, noise: *rand.NewPCG(1, 7), hue: hueLagoon, previous: hueLagoon, mix: 1}
	}
	r.elapsed += dt
	r.colorAge += dt
	r.attack = fr.cue.onset || fr.director.Kick
	r.level = approach(r.level, a.Level, dt, .58)
	r.bass = approach(r.bass, a.Bass, dt, .33)
	r.body = approach(r.body, a.Mid, dt, .42)
	r.air = approach(r.air, a.High, dt, .22)
	rise := 0.
	for i := range r.bands {
		v := a.Mid
		if i < 2 {
			v = a.Bass
		} else if i > 4 {
			v = a.High
		}
		if len(a.Spectrum) == 16 {
			x, y := a.Spectrum[i*2], a.Spectrum[i*2+1]
			if x >= 0 && x <= 1 && y >= 0 && y <= 1 {
				v = (x + y) * .5
			}
		}
		if first {
			r.bands[i] = v
			r.leds[i] = v
		}
		rise += math.Max(0, v-r.bands[i])
		r.bands[i] = approach(r.bands[i], v, dt, .42)
		r.leds[i] = approach(r.leds[i], unit(.48+2.3*(v-r.bands[i])+.8*(v-r.level)), dt, .38)
	}
	r.flux = rise / 8
	r.change = r.attack || r.elapsed > .4 && (r.flux > .045 || math.Abs(a.Level-r.level) > .065)
	if r.change || first {
		r.elapsed = 0
		// Use the transient's spectral balance to vary choices even at identical BPM.
		r.event = r.noise.Uint64() ^ math.Float64bits(17*a.Bass+31*a.High+7*r.flux+a.Mid)
		r.mask = 0
		for i, v := range r.leds {
			if float64((r.event>>(8*i))&255)/255 < .42+.45*v {
				r.mask |= 1 << i
			}
		}
		if r.mask == 0 {
			r.mask = 1 << (r.event % 8)
		}
		if fr.director.Kick && (r.flux > .055 || a.Bass > r.bass+.055) {
			r.mask = 255
		}
		if first || r.colorAge > .45 && (fr.cue.section == "drop" || r.flux > .025 || r.colorAge > 1.35) {
			next := int(r.event % uint64(len(studioHuePalettes)))
			if a.High > r.air+.06 {
				next = hueLagoon
			} else if a.Bass > r.bass+.06 {
				next = hueEmber
			}
			if next == r.hue {
				next = (next + 1 + int((r.event>>12)%4)) % len(studioHuePalettes)
			}
			r.previous, r.hue, r.mix, r.colorAge = r.hue, next, 0, 0
			if first {
				r.mix = 1
			}
		}
	}
	fade := .36
	if fr.cue.section == "drop" {
		fade = .08
	}
	r.mix = unit(r.mix + dt/fade)
	if fr.director.LaserGate && !r.laser {
		r.laserSide = int((r.event >> 19) & 1)
	}
	r.laser = fr.director.LaserGate
}

func (r *liveResponse) color(bank int) [3]float64 {
	return scoreBlendRGB(studioHuePalettes[r.previous][bank], studioHuePalettes[r.hue][bank], smooth01(r.mix))
}

// Each axis has its own travel estimate. DMX has no position feedback.
// The fast path sends the complete destination once, never intermediate
// bytes. Allow the next real accent to redirect a stroke before arrival.
type liveAxis struct {
	started, soft                  bool
	target, position, left, travel float64
	rng                            rand.PCG
}

func (a *liveAxis) move(fr *showFrame, id int, current, center, reach float64) float64 {
	if !fr.fresh || reach <= 0 {
		return current
	}
	r := &fr.response
	soft := fr.cue.section == "break" || fr.cue.section != "drop" && fr.cue.section != "build" && (r.bass < .26 || r.elapsed > .85 || fr.trackRank >= 0 && fr.trackRank < overviewSoft)
	if !a.started {
		*a = liveAxis{started: true, soft: soft, position: current, rng: *rand.NewPCG(r.event, uint64(id+1))}
		return current
	}
	dt := math.Min(fr.dt, .1)
	a.left -= dt
	if a.soft != soft {
		a.left = 0
		a.soft = soft
		a.position = current
	}
	if a.left <= 0 || !soft && r.attack && a.left < a.travel*(.09+unit(r.flux*5)*.16) {
		// Use independent continuations so axes can lead, converge, and separate.
		variation := float64((a.rng.Uint64()^r.event)>>11) / (1 << 53)
		spread := .57 + .43*variation
		if soft {
			spread *= .56 + .31*r.body
		}
		if fr.cue.section == "drop" {
			spread = .72 + .28*variation
		}
		sign := math.Copysign(1, center-current)
		if current == center && a.rng.Uint64()&1 == 1 {
			sign = -1
		}
		if id%6 >= 2 && fr.style == "energetic" {
			// Use the full position domain. A heavy kick favours longer throws,
			// while softer changes can pick a new angle on the same side.
			if soft {
				spread *= .43
			} else {
				spread = math.Sqrt(variation)
				if fr.cue.section == "drop" && r.attack {
					spread = .72 + .28*variation
				}
				if a.rng.Uint64()%5 == 0 && math.Abs(current-center) > .6*reach {
					sign = -sign
					spread *= .35
				}
			}
		}
		a.target = center + sign*reach*spread
		if soft {
			a.travel = 1.35 + 1.6*variation
			if id%6 >= 2 {
				// BEK handles travel internally, including vocal passages.
				a.travel = .52 + .48*variation
			}
		} else {
			// Overlap estimated physical travel. Treble favours quicker panel
			// articulation, low-end weight favours longer head throws.
			rate := 125 + 90*r.air
			if fr.style == "energetic" {
				rate = 185 + 65*r.air
			}
			if id%6 < 2 {
				rate = 205 + 75*r.bass
			} else if id%6 < 4 {
				rate = 85 + 50*r.air
				if fr.style == "energetic" {
					rate = 260 + 90*r.air
				}
			}
			a.travel = math.Max(.22, math.Abs(a.target-current)/rate*(.87+.20*variation))
		}
		a.left = a.travel
	}
	if soft && id%6 < 2 {
		a.position = approach(a.position, a.target, dt, .65+.6*(1-r.body))
	} else {
		a.position = a.target
	}
	return a.position
}
