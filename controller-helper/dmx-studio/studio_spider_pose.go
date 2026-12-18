package dmxstudio

import "math"

const (
	// Reach as in the Direct Auto Spider session (direct_head_auto.go).
	// Hold is a musical length (see spiderHold) with this floor; travel time
	// of the real motors has not been measured.
	spiderHoldFloor = 1.5
	spiderPoseReach = 30
)

// Pose cadence by section: groove one leg every 2 bars, build one leg every
// bar, drop both legs crosswise every bar (a rolling "wave").
func spiderHold(section string, bpm float64) (seconds float64, both bool) {
	beats := 8.0
	switch section {
	case "build":
		beats = 4
	case "drop":
		beats, both = 4, true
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
}

// Only the verified two coarse DMX motors in the Studio Spider profile have
// this behavior. Every music cue picks one fixed integer pose and then leaves
// it unchanged for the hold; no intermediate command bytes are emitted.
func (fr *showFrame) holdSpiderPose(pos *showPos, c map[string]any, bank int) {
	st := &pos.spider
	if !st.initialized || pos.panByte != st.lastPan || pos.tiltByte != st.lastTilt {
		*st = spiderPoseState{initialized: true, lastPan: pos.panByte, lastTilt: pos.tiltByte}
	}
	pos.panV, pos.tiltV = 0, 0
	pos.pan, pos.tilt = float64(st.lastPan*256), float64(st.lastTilt*256)
	if !fr.fresh || fr.cue.section == "break" {
		st.cues, st.hold = stageHeadCue{}, 0
		return
	}

	st.hold += math.Max(0, math.Min(fr.dt, 1/frameRate))
	holdFor, both := spiderHold(fr.cue.section, fr.bpm)
	if !st.cues.accepts(fr, st.hold >= holdFor, bank%2 != 0) {
		return
	}

	var out, in [2]int
	last := [2]int{st.lastPan, st.lastTilt}
	for i, axis := range [...]struct{ center, width string }{{"pan", "width"}, {"tilt", "height"}} {
		center, width := num(c[axis.center]), num(c[axis.width])
		lo := max(0, int(math.Ceil((center-.85*width)/256)))
		hi := min(255, int(math.Floor((center+.85*width)/256)))
		mid := min(hi, max(lo, int(math.Round(center/256))))
		out[i], in[i] = max(lo, mid-spiderPoseReach), min(hi, mid+spiderPoseReach)
		if in[i] <= out[i] || last[i] < lo || last[i] > hi {
			// No usable window, or a pose left outside it: hold, never drag.
			return
		}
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
	st.lastPan, st.lastTilt, st.hold = p[0], p[1], 0
	pos.pan, pos.tilt = float64(st.lastPan*256), float64(st.lastTilt*256)
}

func (f *Feature) isStudioSpider(c, fx map[string]any, scored bool) bool {
	if !scored || !studioOwnsLights(c) || pyStr(fx["profile"]) != "LED Mini Spider 15CH Show" {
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
