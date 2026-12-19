package dmxstudio

import (
	"math"
	"math/rand/v2"
)

// All fixtures read the same audio event. Only the audio stream advances
// the variation source, never the render order, BPM or optical switches.
type liveResponse struct {
	softPhase, softMatch                            float64
	matched                                         bool
	matchNoise                                      rand.PCG
	motion                                          bool
	ready, attack, change, laser                    bool
	level, bass, air, body, flux, elapsed, colorAge float64
	bands                                           [8]float64
	leds                                            [8]float64
	noise                                           rand.PCG
	event                                           uint64
	hue, previous, untilWhite                       int
	colorNoise                                      rand.PCG
	mix                                             float64
	mask                                            uint8
	laserSide                                       int
}

func (r *liveResponse) update(fr *showFrame, a audioSnapshot) {
	dt := math.Min(.1, fr.dt)
	first := !r.ready
	if first {
		*r = liveResponse{ready: true, level: a.Level, bass: a.Bass, body: a.Mid, air: a.High, noise: *rand.NewPCG(1, 7)}
	}
	r.elapsed += dt
	r.colorAge += dt
	r.attack = fr.cue.onset || fr.director.Kick
	// Only a real transient can initiate a motor throw. A falling level,
	// a deck grid tick or a held bass note is not a new attack.
	r.motion = !first && r.attack && a.Level >= .28 && a.Bass >= .24 && a.Bass >= .60*a.Mid &&
		(fr.director.Kick || a.Hit >= .6 || a.Bass-r.bass > .055)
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
	}
	if first {
		r.matchNoise = *rand.NewPCG(r.event, 41)
		r.matched = float64(r.matchNoise.Uint64()%100) < fr.tune.at("spider.wave.match")
	}
	if fr.look.soft {
		next := fr.tune.quietAdvance(r.softPhase, dt, r.body)
		if next < r.softPhase {
			// Each run of the wave picks its own direction for the second leg.
			r.matched = float64(r.matchNoise.Uint64()%100) < fr.tune.at("spider.wave.match")
		}
		r.softPhase = next
		want := 0.
		if r.matched {
			want = 1
		}
		r.softMatch = slewTo(r.softMatch, want, 2*dt)
	}
	r.updateHue(fr, first, dt)
	if fr.director.LaserGate && !r.laser {
		r.laserSide = int((r.event >> 19) & 1)
	}
	r.laser = fr.director.LaserGate
}

// Estimated BEK travel in seconds for a direct coarse DMX command.
// 40 counts take 200 ms, 152 take 452 ms. No position feedback is available.
func bekTravelSeconds(from, to float64) float64 {
	return .110 + .00225*math.Abs(math.Round(to)-math.Round(from))
}

// Each axis owns its deadline. Only Spider can redirect on an early attack.
type liveAxis struct {
	drifting                         bool
	driftGoal, driftWait, driftCarry float64
	started, soft                    bool
	target, position, left, travel   float64
	rng                              rand.PCG
}

func (a *liveAxis) move(fr *showFrame, id int, current, center, reach float64) float64 {
	if (!fr.fresh && (id%6 < 2 || fr.drift == 0)) || reach <= 0 {
		return current
	}
	r := &fr.response
	soft := fr.cue.section == "break" || fr.cue.section != "drop" && fr.cue.section != "build" && (r.bass < .26 || r.elapsed > .85 || fr.trackRank >= 0 && fr.trackRank < overviewSoft)
	if !a.started {
		*a = liveAxis{started: true, soft: soft, position: current, target: current, rng: *rand.NewPCG(r.event, uint64(id+1))}
		return current
	}
	dt := math.Min(fr.dt, .1)
	a.left -= dt
	bek := id%6 >= 2
	// A section change or a kick must not reverse a BEK axis mid-travel.
	if bek && a.left > 1e-9 {
		return a.target
	}
	if bek {
		// Travel time only sets the earliest allowed command. Never queue
		// an old kick for playback in a quiet passage.
		if fr.drift > 0 && !r.motion {
			return a.driftStep(fr, id, current, center, reach, dt)
		}
		a.drifting = false
		if !r.motion {
			return current
		}
		soft = false
		a.left = 0
	}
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
			spread *= fr.tune.at("spider.move.calmReach")/100 + .31*r.body
		}
		if fr.cue.section == "drop" {
			spread = .72 + .28*variation
		}
		sign := math.Copysign(1, center-current)
		if current == center && a.rng.Uint64()&1 == 1 {
			sign = -1
		}
		// The two legs share the event but latch it only when their own
		// travel is due. Mix parallel sweeps, crossings and one short reply.
		if !bek && !soft && fr.style == "energetic" && fr.cue.section == "drop" && r.ready {
			side := 1.
			if r.event&(1<<21) != 0 {
				side = -1
			}
			switch (r.event >> 17) & 3 {
			case 0, 1:
				if id%2 == 1 && r.event&(1<<17) != 0 {
					side = -side
				}
				if side != math.Copysign(1, current-center) || math.Abs(current-center) < .4*reach {
					sign = side
				} else {
					spread *= .37
					sign = side
				}
			case 2:
				if uint64(id%2) == (r.event>>22)&1 {
					spread *= .45
				}
			}
		}
		if id%6 >= 2 && fr.style == "energetic" {
			// Use the full position domain. A heavy kick favours longer throws,
			// while softer changes can pick a new angle on the same side.
			spread = math.Sqrt(variation)
			if fr.cue.section == "drop" && r.attack {
				spread = .72 + .28*variation
			}
			if a.rng.Uint64()%5 == 0 && math.Abs(current-center) > .6*reach {
				sign = -sign
				spread *= .35
			}
		}
		a.target = center + sign*reach*spread
		if !bek && !soft && math.Abs(a.target-current) < .35*reach {
			a.target = center + math.Copysign(.83*reach, center-current)
		}
		if bek {
			a.target = math.Round(a.target)
			a.travel = bekTravelSeconds(current, a.target)

		} else if soft {
			a.travel = fr.tune.at("spider.move.calmTime") * (1 + 1.185*variation)
		} else {
			rate := fr.tune.at("spider.move.speed") * (1 + .366*r.bass)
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

// Gentle, independent arcs. Accumulate fractional distance between commands
// and slow down near each turning point. Never jump back inside a narrow
// vocal window if the previous drop left a leg far outside it.
func (a *liveAxis) driftStep(fr *showFrame, id int, current, center, reach, dt float64) float64 {
	if !a.drifting {
		a.drifting = true
		a.left, a.travel = 0, 0
		a.driftGoal, a.driftCarry, a.driftWait = current, 0, 0
	}
	a.driftWait -= dt
	if a.driftWait > 0 {
		return current
	}
	if math.Abs(a.driftGoal-current) < 1 {
		amount := .28 + .45*float64(a.rng.Uint64()>>11)/(1<<53)
		sign := math.Copysign(1, center-current)
		if current == center && id%2 == 1 {
			sign = -1
		}
		a.driftGoal = math.Round(center + sign*reach*amount)
	}
	distance := a.driftGoal - current
	a.driftWait = .18 + .08*float64(a.rng.Uint64()>>11)/(1<<53)
	a.driftCarry += fr.drift * (2 + 3*float64(a.rng.Uint64()>>11)/(1<<53)) * math.Min(1, math.Sqrt(math.Abs(distance)/18))
	step := math.Min(5, math.Floor(a.driftCarry))
	a.driftCarry -= step
	if step == 0 {
		return current
	}
	a.target = math.Round(slewTo(current, a.driftGoal, step))
	a.left = bekTravelSeconds(current, a.target)
	return a.target
}
