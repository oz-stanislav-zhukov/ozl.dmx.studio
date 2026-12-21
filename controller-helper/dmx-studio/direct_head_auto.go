package dmxstudio

import (
	"crypto/subtle"
	"math"

	"github.com/Cd1s/EngineX-OS/docs/mods/src/modkit"
)

const spiderShowProfile = "LED Mini Spider 15CH Show"

// RGB strobe added by the owner 2026-12-21 (A049..055).
const strobeProfile = "RGB Strobe 7CH"

func (f *Feature) verifiedWholeHead(p string) bool {
	if p == panelProfile {
		return f.verifiedBekHeadCommand()
	}
	if p != spiderShowProfile {
		return false
	}
	want, got := knownManualLayouts[p], f.customProfiles[p]
	if len(want) != 15 || len(got) != len(want) || got[0].Max != 255 || got[1].Max != 255 {
		return false
	}
	for i, source := range want {
		if got[i].Source != source {
			return false
		}
	}
	return true
}

const directAutoStep = 8
const directAutoHold = 3.0

type directHeadAuto struct {
	pan, tilt int
	notBefore float64
	cues      stageHeadCue
	walk      stageHeadWalk
}

func directStages(spec fixtureManualSpec) (stagePath, stageWindow) {
	path, reach := roundedHeadStage, 16
	if spec.fixture.Profile == spiderShowProfile {
		path, reach = wideSpiderStage, 30
	}
	window := stageWindow{rails: [2]manualRange{spec.channels["pan"].limit, spec.channels["tilt"].limit}}
	for i, bound := range window.rails {
		window.center[i] = (bound.Min + bound.Max) / 2
		window.reach[i] = max(0, min(reach, (bound.Max-bound.Min)/2-3))
	}
	return path, window
}

func directStageSeed(frame []byte, spec fixtureManualSpec) bool {
	pan, tilt := spec.channels["pan"], spec.channels["tilt"]
	if !directAutoSeed(frame, pan, tilt) {
		return false
	}
	path, window := directStages(spec)
	current := stagePoint{int(frame[pan.index]), int(frame[tilt.index])}
	probe := stageHeadWalk{}
	return probe.target(path, window, current, 1, directAutoStep) != current
}

// An explicit choice adopts the verified whole head in a running Studio Auto
// session, independently of the saved fixture park policy. Never persisted.
func (f *Feature) requestDirectAuto(req map[string]any, spec fixtureManualSpec, signature string, now float64) error {
	key := spec.fixture
	if !f.Running || !studioOwnsLights(f.Config) || !spec.directHead || !devicePositionSupported(spec) {
		return modkit.Bad("direct head Auto is unavailable in the current output mode")
	}
	m := f.manual.leases[key]
	if m != nil {
		token, _ := req["leaseToken"].(string)
		if m.releasing || len(token) != 32 || subtle.ConstantTimeCompare([]byte(token), []byte(m.token)) != 1 || now >= m.until {
			return modkit.Bad("fixture control lease is missing, expired or owned by another operator")
		}
	} else if _, supplied := req["leaseToken"]; supplied {
		return modkit.Bad("fixture control lease is missing")
	}
	frame := f.devicePositionFrame(spec, signature, now)
	pan, tilt := spec.channels["pan"], spec.channels["tilt"]
	if !directStageSeed(frame, spec) {
		return modkit.Bad("direct head Auto needs a confirmed position with a reachable stage waypoint inside the verified working window")
	}
	if f.manual.autoHeads == nil {
		f.manual.autoHeads = make(map[manualFixture]*directHeadAuto)
	}
	f.manual.autoHeads[key] = &directHeadAuto{
		pan: int(frame[pan.index]), tilt: int(frame[tilt.index]), notBefore: now + directAutoHold,
	}
	if m != nil {
		m.release(now)
	}
	return nil
}

func directAutoSeed(frame []byte, pan, tilt manualChannel) bool {
	if len(frame) != 512 || !pan.motor || !tilt.motor {
		return false
	}
	between := func(ch manualChannel) bool {
		return int(frame[ch.index]) >= ch.limit.Min && int(frame[ch.index]) <= ch.limit.Max
	}
	return between(pan) && between(tilt)
}

func (f *Feature) autoHeadStatus(spec fixtureManualSpec, signature string, now float64) map[string]any {
	if !spec.directHead {
		return nil
	}
	m := f.manual.leases[spec.fixture]
	frame := f.devicePositionFrame(spec, signature, now)
	eligible := f.Running && studioOwnsLights(f.Config) && (m == nil || (!m.releasing && now < m.until))
	ready := directStageSeed(frame, spec)
	status := map[string]any{
		"eligible": eligible && ready,
		"enabled":  f.manual.autoHeads[spec.fixture] != nil,
	}
	if eligible && len(frame) == 512 && !ready {
		status["reason"] = "position_outside_stage_path"
	}
	return status
}

func (f *Feature) renderDirectHeadAuto(fx map[string]any, frame []byte, now float64, show *showFrame) {
	if len(f.manual.autoHeads) == 0 || !f.Running || !studioOwnsLights(f.Config) || len(frame) != 512 {
		return
	}
	key := manualTarget(fx)
	a := f.manual.autoHeads[key]
	if a == nil || f.manual.leases[key] != nil {
		return
	}
	s, ok := f.fixtureManualSpec(fx)
	if !ok || !s.directHead {
		delete(f.manual.autoHeads, key)
		return
	}
	pan, tilt := s.channels["pan"], s.channels["tilt"]
	if !pan.motor || !tilt.motor {
		delete(f.manual.autoHeads, key)
		return
	}
	bank := f.perf.banks[showKey(fx)]
	answer := (key.Profile == panelProfile) != (bank%2 != 0)
	if show == nil || !show.music || !show.fresh || show.cue.section == "break" || now < f.lastOutputAt || f.lastOutputAt < 0 || now-f.lastOutputAt > devicePositionFresh {
		a.notBefore, a.cues = now+directAutoHold, stageHeadCue{}
	} else if a.cues.accepts(show, now >= a.notBefore, answer) {
		path, window := directStages(s)
		sign := 1 - 2*(bank%2)
		if key.Profile == panelProfile {
			sign = -sign
		}
		p := a.walk.target(path, window, stagePoint{a.pan, a.tilt}, sign, directAutoStep)
		a.pan, a.tilt, a.notBefore = p[0], p[1], now+directAutoHold
	}
	frame[pan.index], frame[tilt.index] = byte(a.pan), byte(a.tilt)
	p := f.perf.pos[showKey(fx)]
	p.panByte, p.tiltByte = a.pan, a.tilt
	p.pan, p.tilt, p.panV, p.tiltV = float64(a.pan*256), float64(a.tilt*256), 0, 0
	f.perf.pos[showKey(fx)] = p
}

// A parked fixture returns from Manual by holding its last commanded position.
// For an active Auto session, seed the new phrase from that same position.
func (f *Feature) resumeHeadAtLastCommand(fx map[string]any, m *fixtureManualLease, now float64) {
	key := manualTarget(fx)
	pan, okPan := m.motorByte["pan"]
	tilt, okTilt := m.motorByte["tilt"]
	if !okPan || !okTilt {
		return
	}
	if a := f.manual.autoHeads[key]; a != nil {
		a.pan, a.tilt, a.notBefore = pan, tilt, now+directAutoHold
		a.walk, a.cues = stageHeadWalk{}, stageHeadCue{}
	}
	if !studioOwnsLights(f.Config) || (key.Profile == panelProfile && fx["motionEnabled"] != true) {
		if f.manual.heldHeads == nil {
			f.manual.heldHeads = make(map[manualFixture][2]int)
		}
		f.manual.heldHeads[key] = [2]int{pan, tilt}
	}
}

func (f *Feature) renderParkedManualHead(fx map[string]any, frame []byte) {
	if len(f.manual.heldHeads) == 0 || len(frame) != 512 || !f.Running {
		return
	}
	key := manualTarget(fx)
	pose, held := f.manual.heldHeads[key]
	if !held || !f.verifiedWholeHead(key.Profile) ||
		f.manual.leases[key] != nil || f.manual.autoHeads[key] != nil {
		return
	}
	limit := f.customProfiles[key.Profile][0].Max
	frame[key.Address-1], frame[key.Address] = byte(min(limit, pose[0])), byte(pose[1])
}

// A zero-width Auto setting does not collapse the separate Manual target
// window. The fallback is the existing Studio's tuned, bounded travel.
func (f *Feature) mainHeadRange(source string, maximum int) manualRange {
	size := "width"
	if source == "tilt" {
		size = "height"
	}
	center := num(studioAutoValue(f.Config, source))
	width := num(studioAutoValue(f.Config, size))
	if width < 6*256 {
		width = num(studioAutoControls[size])
	}
	edge := float64(maximum * 256)
	width = math.Min(width, edge/2)
	center = math.Max(width, math.Min(edge-width, center))
	return manualRange{Min: max(0, int(math.Ceil((center-width)/256))), Max: min(maximum, int(math.Floor((center+width)/256)))}
}
