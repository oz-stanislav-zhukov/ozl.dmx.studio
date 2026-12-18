package dmxstudio

import "math"

const (
	// Reach as in the Direct Auto Spider session (direct_head_auto.go).
	// Hold is a musical length (see spiderHold) with this floor; travel time
	// of the real motors has not been measured.
	spiderHoldFloor = .45
	spiderPoseReach = 30
	// Owner 2026-12-19: in drops the legs throw across the whole range in
	// time ("туда-сюда"), in soft parts they turn smoothly.
	spiderDropReach = 100 // bytes from center: 28 / 228 at center 128
	spiderSoftReach = 30
	spiderSoftBeats = 16.0 // one smooth sway per 16 beats
	spiderSoftSlew  = 40.0 // bytes per second
	spiderDropFloor = .3   // s, never re-target faster than this
)

// Pose cadence by section: groove one leg every 2 bars, build one leg every
// bar, drop both legs crosswise every bar (a rolling "wave").
func spiderHold(section string, bpm float64) (seconds float64, both bool) {
	beats := 2.0
	switch section {
	case "build":
		beats = 1
	case "drop":
		beats, both = 1, true
	}
	return math.Max(spiderHoldFloor, beats*60/math.Max(30, bpm)), both
}

// Two independent legs: lower byte = outward, higher byte = inward.
// Each accepted cue moves exactly one leg end to end.
var spiderLegPoses = [4][2]bool{{false, false}, {true, false}, {true, true}, {false, true}}

type spiderPoseState struct {
	initialized       bool
	lastPan, lastTilt int
	hold              float64
	cues              stageHeadCue
	next              int
	cross             bool
	sway              float64    // soft-part phase, cycles
	softPos           [2]float64 // soft-part position, bytes
	softInit          bool
	seeded            bool // pose came from the previous output, not a cue
}

// Only the verified two coarse DMX motors in the Studio Spider profile have
// this behavior. Every music cue picks one fixed integer pose and then leaves
// it unchanged for the hold; no intermediate command bytes are emitted.
func (fr *showFrame) holdSpiderPose(pos *showPos, c map[string]any, bank int) {
	st := &pos.spider
	if !st.initialized || pos.panByte != st.lastPan || pos.tiltByte != st.lastTilt {
		*st = spiderPoseState{initialized: true, lastPan: pos.panByte, lastTilt: pos.tiltByte, seeded: true}
	}
	pos.panV, pos.tiltV = 0, 0
	pos.pan, pos.tilt = float64(st.lastPan*256), float64(st.lastTilt*256)
	if !fr.fresh || fr.cue.section == "break" {
		st.cues, st.hold = stageHeadCue{}, 0
		return
	}

	dt := math.Max(0, math.Min(fr.dt, 1/frameRate))
	st.hold += dt
	mode := fr.driveSection()
	if mode == "soft" {
		fr.swaySpider(st, pos, c, bank, dt)
		return
	}
	reach := spiderPoseReach
	holdFor, both := spiderHold(fr.cue.section, fr.bpm)
	if mode == "drop" {
		// Both legs to opposite far ends every beat, kicks keep it on time.
		reach, both = spiderDropReach, true
		holdFor = math.Max(spiderDropFloor, 60/math.Max(30, fr.bpm)*.9)
	}
	if !st.cues.accepts(fr, st.hold >= holdFor, bank%2 != 0) {
		return
	}

	var out, in [2]int
	last := [2]int{st.lastPan, st.lastTilt}
	for i, axis := range [...]struct{ center, width string }{{"pan", "width"}, {"tilt", "height"}} {
		center, width := num(c[axis.center]), num(c[axis.width])
		half := .85 * width
		if mode == "drop" {
			half = math.Max(half, spiderDropReach*256)
		}
		lo := max(0, int(math.Ceil((center-half)/256)))
		hi := min(255, int(math.Floor((center+half)/256)))
		mid := min(hi, max(lo, int(math.Round(center/256))))
		out[i], in[i] = max(lo, mid-reach), min(hi, mid+reach)
		if in[i] <= out[i] {
			return // no usable window: hold
		}
		_ = last
	}
	pose := spiderLegPoses[st.next]
	if both {
		// Both legs swap to opposite ends at once: a crosswise roll.
		st.cross = !st.cross
		pose = [2]bool{st.cross, !st.cross}
	} else {
		st.next = (st.next + 1) % len(spiderLegPoses)
	}
	var p [2]int
	for i := range p {
		inward := pose[i] != (bank%2 != 0) // mirror neighbouring Spiders
		p[i] = out[i]
		if inward {
			p[i] = in[i]
		}
	}
	st.lastPan, st.lastTilt, st.hold, st.softInit, st.seeded = p[0], p[1], 0, false, false
	pos.pan, pos.tilt = float64(st.lastPan*256), float64(st.lastTilt*256)
}

func (f *Feature) isStudioSpider(c, fx map[string]any, scored bool) bool {
	if !scored || pyStr(fx["profile"]) != "LED Mini Spider 15CH Show" {
		return false
	}
	profile := "LED Mini Spider 15CH Show"
	known, active := knownManualLayouts[profile], f.customProfiles[profile]
	if len(known) != 15 || len(active) != len(known) {
		return false
	}
	for i, source := range known {
		if active[i].Source != source {
			return false
		}
	}
	return true
}

// swaySpider: soft parts turn both legs smoothly and continuously (mirrored),
// slew-limited, instead of jumping between poses.
func (fr *showFrame) swaySpider(st *spiderPoseState, pos *showPos, c map[string]any, bank int, dt float64) {
	st.cues = stageHeadCue{}
	st.sway += dt * fr.bpm / 60 / spiderSoftBeats
	st.sway -= math.Floor(st.sway)
	s := math.Sin(2 * math.Pi * st.sway)
	if bank%2 != 0 {
		s = -s // mirror neighbouring Spiders
	}
	cur := [2]*int{&st.lastPan, &st.lastTilt}
	for i, axis := range [...]struct{ center, width string }{{"pan", "width"}, {"tilt", "height"}} {
		center, width := num(c[axis.center]), num(c[axis.width])
		reach := math.Min(spiderSoftReach, .85*width/256)
		dir := 1.0
		if i == 1 {
			dir = -1 // legs turn against each other
		}
		if lo, hi := (center-.85*width)/256, (center+.85*width)/256; float64(*cur[i]) < lo-1 || float64(*cur[i]) > hi+1 {
			if st.seeded {
				return // seeded pose outside the working window: hold, never drag
			}
		}
		target := math.Max(0, math.Min(255, center/256+dir*reach*s))
		v := &st.softPos[i]
		if !st.softInit {
			v0 := float64(*cur[i])
			*v = v0
		}
		step := spiderSoftSlew * dt
		*v += math.Max(-step, math.Min(step, target-*v))
		*cur[i] = int(math.Round(*v))
	}
	st.softInit = true
	pos.pan, pos.tilt = float64(st.lastPan*256), float64(st.lastTilt*256)
}
