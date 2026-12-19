package dmxstudio

import "math"

const (
	// Floor of the hold. The musical hold is also never shorter than 8 beats
	// (owner limit for enabled BEKBOES music motion; gear chatter reported).
	bekHeadHoldSeconds = 3.0
	bekHeadHoldBeats   = 8.0
	bekPoseReach       = 30
)

type bekHeadCommand struct {
	initialized                 bool
	travel, duration, heldBeats float64
	from, to                    [4]int
	pan, tilt                   int
	hold                        float64
	cues                        stageHeadCue
	next                        int
	panel                       [2]int  // half-head 1/2 commands, position branch only
	high                        [4]bool // per channel: last pose was the high one
}

// Only use integer target-and-hold with the exact, owner-measured software
// profile and existing motion opt-in. No statement is made about actual
// mechanical positions, travel time or the separate rotating panel.
func (f *Feature) verifiedBekHeadCommand() bool {
	const profile = "BEKBOES DW-8BLL 18CH"
	want, got := knownManualLayouts[profile], f.customProfiles[profile]
	if len(want) != 18 || len(got) != 18 || got[0].Max != 235 || got[1].Max != 255 {
		return false
	}
	for i, source := range want {
		if got[i].Source != source {
			return false
		}
	}
	return true
}

// Outside Studio Auto, retain fixed poses. Each accepted cue moves exactly ONE
// channel to its other pose, in the order body pan, half-head 1, body tilt,
// half-head 2, then holds. No intermediate bytes; the fixture's own drive
// does the travel. One channel per cue shows which axis misbehaves.
var bekPoseOrder = [4]int{0, 2, 1, 3} // 0 pan, 1 tilt, 2 half-head 1, 3 half-head 2

// rails/poses: [pan, tilt, half1, half2] stable windows from the Studio
// controls, not the tempo-limited sweep window.
func (st *bekHeadCommand) holdTarget(fr *showFrame, pos *showPos, rails [4]manualRange, low, high [4]int, bank int) {
	panel := [2]int{min(bekPanelPositionMax, pos.panelPanByte), min(bekPanelPositionMax, pos.panelTiltByte)}
	if !st.initialized || pos.panByte != st.pan || pos.tiltByte != st.tilt || panel != st.panel {
		*st = bekHeadCommand{initialized: true, pan: pos.panByte, tilt: pos.tiltByte, panel: panel}
	}
	defer func() {
		pos.panV, pos.tiltV, pos.panelPanV, pos.panelTiltV = 0, 0, 0, 0
		pos.pan, pos.tilt = float64(st.pan*256), float64(st.tilt*256)
		pos.panelPan, pos.panelTilt = float64(st.panel[0]), float64(st.panel[1])
	}()
	if fr.studio || st.duration > 0 {
		st.glide(fr, rails, low, high, bank)
		return
	}
	if !fr.fresh || fr.cue.section == "break" {
		st.cues, st.hold = stageHeadCue{}, 0
		return
	}
	st.hold += math.Max(0, math.Min(1/frameRate, fr.dt))
	if !st.cues.accepts(fr, st.hold >= math.Max(bekHeadHoldSeconds, bekHeadHoldBeats*60/math.Max(30, fr.bpm)), bank%2 == 0) {
		return
	}
	ch := bekPoseOrder[st.next]
	st.next = (st.next + 1) % len(bekPoseOrder)
	value := [4]*int{&st.pan, &st.tilt, &st.panel[0], &st.panel[1]}[ch]
	if high[ch] <= low[ch] || *value < rails[ch].Min || *value > rails[ch].Max {
		return // no usable window, or left outside it: hold this channel, never drag
	}
	st.high[ch] = !st.high[ch]
	*value = low[ch]
	if st.high[ch] != (bank%2 != 0) {
		*value = high[ch]
	}
	st.hold = 0
}

// Each destination is latched for an entire move and eight beats at rest.
// The maximum slope of smoothstep is 1.5. Stretch the move to fit all axes.
func (st *bekHeadCommand) glide(fr *showFrame, rails [4]manualRange, low, high [4]int, bank int) {
	if !fr.fresh {
		return
	}
	dt := math.Max(0, math.Min(fr.dt, 1/frameRate))
	if st.duration == 0 {
		st.hold += dt
		st.heldBeats += dt * fr.bpm / 60
		if st.hold < bekHeadHoldSeconds || st.heldBeats < bekHeadHoldBeats {
			return
		}
		st.from = [4]int{st.pan, st.tilt, st.panel[0], st.panel[1]}
		st.to = st.from
		span := .68
		switch fr.driveSection() {
		case "build":
			span = .7 + .2*fr.look.build
		case "drop":
			span = 1
		}
		st.duration = 4 * 60 / math.Max(30, fr.bpm)
		angle := float64(st.next)*math.Pi/4 + float64(bank)*math.Pi
		if fr.style == "energetic" && fr.driveSection() == "drop" {
			// Cross the full working window on the next eligible move.
			angle = math.Pi / 4
			if st.pan >= (low[0]+high[0])/2 {
				angle += math.Pi
			}
		}
		st.next = (st.next + 1) % 8
		for i, v := range [...]float64{math.Cos(angle), math.Sin(angle), -math.Sin(angle), -math.Cos(angle)} {
			if high[i] <= low[i] || st.from[i] < rails[i].Min || st.from[i] > rails[i].Max {
				continue
			}
			if fr.style == "energetic" && fr.driveSection() == "drop" {
				v = math.Copysign(1, v)
			}
			st.to[i] = int(math.Round((float64(low[i]+high[i]) + span*v*float64(high[i]-low[i])) / 2))
			speed := 32.
			if i >= 2 {
				speed = 20
			}
			distance := math.Abs(float64(st.to[i] - st.from[i]))
			// Peak acceleration is 6*distance/duration², bounded by 3*speed.
			st.duration = math.Max(st.duration, math.Max(1.5*distance/speed, math.Sqrt(2*distance/speed)))
		}
		st.hold, st.heldBeats = 0, 0
	}
	st.travel += dt
	mix := smooth01(st.travel / st.duration)
	for i, axis := range [...]*int{&st.pan, &st.tilt, &st.panel[0], &st.panel[1]} {
		*axis = st.from[i] + int(math.Round(float64(st.to[i]-st.from[i])*mix))
	}
	if st.travel >= st.duration {
		st.travel, st.duration = 0, 0
	}
}
