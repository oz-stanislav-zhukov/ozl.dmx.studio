package dmxstudio

import "math"

const (
	// Same accepted limits as the Direct Auto Spider session
	// (direct_head_auto.go: reach 30, directAutoHold). Not a measured speed.
	spiderHoldSeconds = 3.0
	spiderPoseReach   = 30
)

// Two independent legs: lower byte = outward, higher byte = inward.
// Each accepted cue moves exactly one leg end to end.
var spiderLegPoses = [4][2]bool{{false, false}, {true, false}, {true, true}, {false, true}}

type spiderPoseState struct {
	initialized       bool
	lastPan, lastTilt int
	hold              float64
	cues              stageHeadCue
	next              int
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
	if !st.cues.accepts(fr, st.hold >= spiderHoldSeconds, bank%2 != 0) {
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
	st.next = (st.next + 1) % len(spiderLegPoses)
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
