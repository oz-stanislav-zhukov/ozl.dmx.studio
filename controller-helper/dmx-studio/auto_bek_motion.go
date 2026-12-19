package dmxstudio

import "math"

// The BEKBOES accepts coarse absolute positions. Do not ask its motor to
// follow every short-lived score target: complete a smooth circuit at a
// musical pace, below the existing speed limit, across score changes.
type bekCircuit struct {
	started                            bool
	phase, rate, entry                 float64
	seedA, seedB, previousA, previousB float64
	strokeA, strokeB                   bekHalfStroke
}

// Re-shape the next half stroke only at its turning point. Both endpoints
// stay fixed while travelling between them, so a drop cannot reverse this
// axis between turns or increase its maximum instantaneous slope.
type bekHalfStroke struct {
	started  bool
	half     int
	from, to float64
}

func (s *bekHalfStroke) target(phase float64, axis bekAxis, reach float64) float64 {
	angle := math.Mod(phase, 2*math.Pi)
	if angle < 0 {
		angle += 2 * math.Pi
	}
	half := int(angle / math.Pi)
	sign := float64(1 - 2*half)
	// Do not make an already small high-BPM window any narrower.
	radius := math.Min(axis.radius, math.Max(7.5, axis.radius*reach))
	if !s.started || half != s.half {
		begin := s.to
		if !s.started {
			begin = axis.center + sign*radius
		}
		*s = bekHalfStroke{true, half, begin, axis.center - sign*radius}
	}
	blend := .5 * (1 - math.Cos(angle-float64(half)*math.Pi))
	return s.from + (s.to-s.from)*blend
}

type bekCircuits struct {
	rotation    bekRotation
	body, panel bekCircuit
	headCommand bekHeadCommand
}

type bekAxis struct {
	pos, velocity          float64
	center, radius, lo, hi float64
}

func boundedBekAxis(pos, velocity, center, radius, lo, hi float64) bekAxis {
	lo = math.Min(lo, hi)
	center = math.Max(lo, math.Min(hi, center))
	radius = math.Max(0, math.Min(radius, math.Min(center-lo, hi-center)))
	return bekAxis{pos: pos, velocity: velocity, center: center, radius: radius, lo: lo, hi: hi}
}

func (c *bekCircuit) move(frame showFrame, a, b bekAxis, bpm, beats, speed, phaseOffset, reach float64) (float64, float64, float64, float64) {
	// A return from a fixture lease uses the position seeded by the
	// existing release path, rather than any hidden continuation.
	if !c.started || math.Abs(a.pos-c.previousA) > 1e-7 || math.Abs(b.pos-c.previousB) > 1e-7 {
		na := (a.pos - a.center) / math.Max(a.radius, 1)
		nb := (b.pos - b.center) / math.Max(b.radius, 1)
		phase := phaseOffset
		if math.Hypot(na, nb) > .08 {
			phase = math.Atan2(nb, na)
		}
		*c = bekCircuit{started: true, phase: phase, seedA: a.pos, seedB: b.pos, previousA: a.pos, previousB: b.pos}
	}
	if !frame.fresh {
		c.rate = 0 // never keep moving through stale audio, silence or a paused deck
		return a.pos, 0, b.pos, 0
	}
	// Do not catch up a blocked writer by issuing a multiple-frame step.
	frame.dt = math.Min(frame.dt, 1/frameRate)
	capRadius := math.Max(a.radius, b.radius)
	wanted := 0.0
	if capRadius > 0 && frame.cue.section != "break" {
		wanted = math.Min(2*math.Pi*bpm/(60*beats), .68*speed/capRadius)
	}
	nextRate := slewTo(c.rate, wanted, .65*frame.dt)
	c.phase = math.Remainder(c.phase+.5*(c.rate+nextRate)*frame.dt, 2*math.Pi)
	c.rate = nextRate
	if frame.cue.section != "break" {
		c.entry = math.Min(2.4, c.entry+frame.dt)
	}
	blend := smooth01(c.entry / 2.4)
	aimA := a.center + a.radius*math.Cos(c.phase)
	aimB := b.center + b.radius*math.Sin(c.phase)
	if reach > 0 {
		aimA = c.strokeA.target(c.phase, a, reach)
		aimB = c.strokeB.target(c.phase-math.Pi/2, b, reach)
	}
	// Keep the initial entry continuous from the prior command. Clamp a
	// retightened window at the target; the existing axis solver handles
	// the safe return of a fixture that started outside that window.
	aimA = math.Max(a.lo, math.Min(a.hi, c.seedA+(aimA-c.seedA)*blend))
	aimB = math.Max(b.lo, math.Min(b.hi, c.seedB+(aimB-c.seedB)*blend))
	x, vx := frame.axis(a.pos, a.velocity, aimA, speed, a.lo, a.hi, true)
	y, vy := frame.axis(b.pos, b.velocity, aimB, speed, b.lo, b.hi, true)
	c.previousA, c.previousB = x, y
	return x, vx, y, vy
}

// BEKBOES local 5/6: 0..127 absolute half-head position; 128..255 rotation.
const (
	bekPanelPositionMax = 127
	bekPanelPoseReach   = 24 // half-head poses center±24: 69 / 117 at the Studio window
)

func smoothBekMusic(frame *showFrame, c, fx map[string]any, scored bool) bool {
	enabled, _ := fx["motionEnabled"].(bool)
	return enabled && scored && frame.music && pyStr(fx["profile"]) == "BEKBOES DW-8BLL 18CH" &&
		(studioOwnsLights(c) || c["musicMode"] == "hybrid")
}

func (f *Feature) moveBekMusic(frame *showFrame, c map[string]any, pos *showPos, coarse, width, height float64, bank int) {
	bpm := num(c["bpm"])
	if f.clock.deck != 0 && f.clock.bpm > 0 {
		bpm = f.clock.bpm
	}
	bpm = math.Max(30, math.Min(300, bpm))
	// Budget inside the smallest previous scored head travel (8 beats),
	// not the real-time chapter envelope, so cues cannot reverse a head.
	bodyTravel := .84 * coarse * (8 * 60 / bpm) / (2 * math.Pi) * .8
	bodyBeats, elevation := 16.0, .90
	reach := 0.0
	if studioOwnsLights(c) {
		reach = frame.studioSweepReach()
	} else {
		// The existing hybrid mode already used a narrow, slower arc.
		// Keep its observed rate conservative as well as its hard limits.
		bodyBeats, elevation = 24, .59
	}
	centerPan, centerTilt := num(c["pan"])/256, num(c["tilt"])/256
	bodyA := boundedBekAxis(pos.pan/256, pos.panV/256, centerPan, math.Min(18, bodyTravel), math.Max(0, centerPan-width/256), math.Min(235, centerPan+width/256))
	bodyB := boundedBekAxis(pos.tilt/256, pos.tiltV/256, centerTilt, math.Min(17, bodyTravel*elevation), math.Max(0, centerTilt-height/256), math.Min(65535./256, centerTilt+height/256))
	panelWidth, panelHeight := math.Min(34, num(c["width"])/256), math.Min(34, num(c["height"])/256)
	// Swing entirely inside the 0..127 position branch, never through 128.
	ca, cb := bekPanelPositionMax-panelWidth, bekPanelPositionMax-panelHeight
	if f.verifiedBekHeadCommand() {
		pos.bek.body, pos.bek.panel = bekCircuit{}, bekCircuit{}
		if frame.studio && frame.style == "energetic" {
			// Only pan is addressed by position. Do not write new tilt
			// or panel destinations behind continuous rotation.
			pos.panV, pos.tiltV, pos.panelPanV, pos.panelTiltV = 0, 0, 0, 0
			pos.pan = float64(pos.panByte * 256)
			pos.tilt = float64(pos.tiltByte * 256)
			if pos.manualReturn > 0 {
				pos.manualReturn = math.Max(0, pos.manualReturn-frame.dt)
			} else {
				pos.pan = float64(pos.bek.rotation.pan(frame, pos.panByte) * 256)
			}
			return
		}
		var rails [4]manualRange
		var low, high [4]int
		for i, w := range [...]struct{ center, half, top, reach float64 }{
			{centerPan, .85 * num(c["width"]) / 256, 235, bekPoseReach},
			{centerTilt, .85 * num(c["height"]) / 256, 255, bekPoseReach},
			{ca, panelWidth, bekPanelPositionMax, bekPanelPoseReach},
			{cb, panelHeight, bekPanelPositionMax, bekPanelPoseReach},
		} {
			lo := int(math.Max(0, math.Ceil(w.center-w.half)))
			hi := int(math.Min(w.top, math.Floor(w.center+w.half)))
			mid := min(hi, max(lo, int(math.Round(w.center))))
			rails[i] = manualRange{lo, hi}
			low[i], high[i] = max(lo, mid-int(w.reach)), min(hi, mid+int(w.reach))
		}
		pos.bek.headCommand.holdTarget(frame, pos, rails, low, high, bank)
		return
	} else {
		pos.bek.headCommand = bekHeadCommand{}
		p, v, t, u := pos.bek.body.move(*frame, bodyA, bodyB, bpm, bodyBeats, coarse, float64(bank)*math.Pi, reach)
		pos.pan, pos.panV, pos.tilt, pos.tiltV = p*256, v*256, t*256, u*256
	}

	// Legacy hybrid (not Studio Auto) keeps its original swing around 128.
	panelA := boundedBekAxis(pos.panelPan, pos.panelPanV, 128, math.Min(20, panelWidth*.59), 128-panelWidth, 128+panelWidth)
	panelB := boundedBekAxis(pos.panelTilt, pos.panelTiltV, 128, math.Min(17, panelHeight*.50), 128-panelHeight, 128+panelHeight)
	panelSpeed := math.Min(coarse, 20)
	pos.panelPan, pos.panelPanV, pos.panelTilt, pos.panelTiltV = pos.bek.panel.move(*frame, panelA, panelB, bpm, 18, panelSpeed, math.Pi/2+float64(bank)*math.Pi, 0)
}
