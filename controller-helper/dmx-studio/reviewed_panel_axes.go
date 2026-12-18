package dmxstudio

import (
	"bytes"
	"encoding/json"
	"io"
	"math"
	"os"
	"path/filepath"

	"github.com/Cd1s/EngineX-OS/docs/mods/src/modkit"
)

const panelProfile = "BEKBOES DW-8BLL 18CH"

var panelNames = [...]string{"panelPan", "panelTilt"}

// Only documented, contiguous absolute-position windows qualify. Do not add
// speed/direction personalities here even if their bytes happen to be close.
type panelEvidence struct {
	ID, Hardware, Personality, Source, Axis string
	Min, Max, Park                          int
	Poses                                   []int
	Hold                                    float64
}

// Intentionally EMPTY: no trusted source proves 020/021 on the installed unit.
// Neither a downloaded show nor a remotely supplied custom profile can add proof.
var reviewedPanelMaps = []panelEvidence{}

type panelOpt struct {
	Universe int    `json:"universe"`
	Address  int    `json:"address"`
	Axis     string `json:"axis"`
	Evidence string `json:"evidence"`
	Mode     string `json:"mode"`
}

type panelKey struct {
	universe, address, index int
}
type panelLane struct {
	proof              panelEvidence
	mode, initialMode  string
	started            bool
	value, next        int
	changed, nextMusic float64
	leaseOwner         string
	pending            *panelChange
}

type panelChange struct {
	owner, mode string
	from, to    int
}

func (l *panelLane) restart() {
	l.started, l.mode, l.pending, l.leaseOwner = false, l.initialMode, nil, ""
	l.nextMusic = 0
}
func (f *Feature) freshPanelByte(key manualFixture, slot, expected int, now float64) bool {
	patch, _ := objects(f.Config["patch"])
	frame, sent := f.frames[key.Universe], f.lastOutputFrames[key.Universe]
	return f.lastOutputSignature == patchSignature(patch) && f.manual.ready != "" && f.manual.ready == f.manual.revision &&
		now >= f.lastOutputAt && f.lastOutputAt >= 0 && now-f.lastOutputAt <= devicePositionFresh &&
		len(frame) == 512 && len(sent) == 512 && int(frame[slot]) == expected && int(sent[slot]) == expected
}

type panelLanes map[panelKey]*panelLane

func panelIndex(field string) int {
	for k, n := range panelNames {
		if n == field {
			return k
		}
	}
	return -1
}

func (p panelEvidence) valid() bool {
	if p.ID == "" || p.Hardware == "" || p.Personality != "18CH:absolute-position" || p.Source == "" ||
		panelIndex(p.Axis) < 0 || p.Min < 0 || p.Max > 255 || p.Min >= p.Max ||
		p.Park < p.Min || p.Park > p.Max || len(p.Poses) < 2 || len(p.Poses) > 16 ||
		math.IsNaN(p.Hold) || math.IsInf(p.Hold, 0) || p.Hold < 3 || p.Hold > 120 {
		return false
	}
	seen := map[int]bool{}
	for _, v := range p.Poses {
		if v < p.Min || v > p.Max || seen[v] {
			return false
		}
		seen[v] = true
	}
	return true
}

// The local opt-in only selects a known proof ID, firmware/personality and an
// individual lane; the local file cannot define slot numbers, ranges or bytes.
func loadPanelLanes(r io.Reader, catalog []panelEvidence) panelLanes {
	var data struct {
		Version int        `json:"version"`
		Axes    []panelOpt `json:"axes"`
	}
	raw, err := io.ReadAll(io.LimitReader(r, 8193))
	if err != nil || len(raw) > 8192 {
		return nil
	}
	d := json.NewDecoder(bytes.NewReader(raw))
	d.DisallowUnknownFields()
	if d.Decode(&data) != nil || d.Decode(new(any)) != io.EOF || data.Version != 1 || len(data.Axes) > 32 {
		return nil
	}
	out := panelLanes{}
	for _, a := range data.Axes {
		i := panelIndex(a.Axis)
		if i < 0 || a.Universe < 1 || a.Universe > 32768 || a.Address < 1 || a.Address > 495 ||
			(a.Mode != "manual" && a.Mode != "music") {
			return nil
		}
		k := panelKey{a.Universe, a.Address, i}
		if out[k] != nil {
			return nil
		}
		var match *panelEvidence
		for j := range catalog {
			p := &catalog[j]
			if p.ID == a.Evidence && p.Axis == a.Axis && p.valid() {
				if match != nil {
					return nil
				}
				match = p
			}
		}
		if match == nil {
			return nil
		}
		out[k] = &panelLane{proof: *match, mode: a.Mode, initialMode: a.Mode}
	}
	return out
}

func localPanelLanes(state string) panelLanes {
	if len(reviewedPanelMaps) == 0 {
		return nil
	}
	file, err := os.Open(filepath.Join(state, "panel-position-local.json"))
	if err != nil {
		return nil
	}
	defer file.Close()
	return loadPanelLanes(file, reviewedPanelMaps)
}

func (f *Feature) panelLaneFor(fx map[string]any, i int) (*panelLane, int) {
	if i < 0 || i >= len(panelNames) || len(f.panels) == 0 || fx["motionEnabled"] != true ||
		fx["profile"] != panelProfile || !f.verifiedBekHeadCommand() {
		return nil, 0
	}
	key := manualTarget(fx)
	slot := key.Address - 1 + 4 + i // fixed local 5 and 6 ONLY; no arbitrary channel input
	if key.Address < 1 || key.Address > 495 || slot < 0 || slot >= 512 {
		return nil, 0
	}
	lane := f.panels[panelKey{key.Universe, key.Address, i}]
	if lane == nil || lane.proof.Axis != panelNames[i] ||
		lane.proof.Max > f.customProfiles[panelProfile][4+i].Max {
		return nil, 0
	}
	return lane, slot
}

func (l *panelLane) begin(prev []byte, slot int, now float64) {
	if l.started {
		return
	}
	l.started = true
	l.value, l.changed, l.next = l.proof.Park, now, 0
	if len(prev) == 512 {
		b := int(prev[slot])
		if b >= l.proof.Min && b <= l.proof.Max {
			l.value = b
		}
	}
}

func (f *Feature) renderPanelLanes(fx map[string]any, frame []byte, now float64, show *showFrame) {
	if !f.Running || len(frame) != 512 || len(f.panels) == 0 {
		return
	}
	key := manualTarget(fx)
	for i := range panelNames {
		l, slot := f.panelLaneFor(fx, i)
		if l == nil {
			continue
		}
		var prev []byte
		if !l.started {
			patch, _ := objects(f.Config["patch"])
			if f.lastOutputSignature == patchSignature(patch) {
				prev = f.lastOutputFrames[key.Universe]
			}
		}
		l.begin(prev, slot, now)
		owner := ""
		if m := f.manual.leases[key]; m != nil && !m.releasing && now < m.until {
			owner = m.owner
		}
		if l.leaseOwner != "" && l.leaseOwner != owner {
			l.mode, l.leaseOwner, l.changed, l.nextMusic = l.initialMode, "", now, now+l.proof.Hold
		}
		if edit := l.pending; edit != nil {
			l.pending = nil
			if owner != "" && owner == edit.owner && l.value == edit.from && f.freshPanelByte(key, slot, edit.from, now) {
				l.value, l.mode, l.changed, l.nextMusic, l.leaseOwner = edit.to, edit.mode, now, now+l.proof.Hold, owner
			}
		}
		if l.mode == "music" && (show == nil || !show.fresh || !show.music || show.cue.section == "break") {
			// No catch-up pose on resume. Stale audio just holds the last target.
			l.nextMusic = now + l.proof.Hold
		} else if l.mode == "music" && show != nil && show.cue.studioOnset && show.cue.studioDownbeat &&
			now >= l.changed+l.proof.Hold && now >= l.nextMusic {
			v := l.proof.Poses[l.next]
			l.next = (l.next + 1) % len(l.proof.Poses)
			l.changed, l.value = now, v
		}
		frame[slot] = byte(l.value) // exactly one integer target; no slew, easing or midpoint
	}
}

func (f *Feature) panelStatus(fx map[string]any, now float64) map[string]any {
	if fx["profile"] != panelProfile || !f.verifiedBekHeadCommand() {
		return nil
	}
	rows := map[string]any{}
	key := manualTarget(fx)
	lease := f.manual.leases[key]
	owned := lease != nil && !lease.releasing && lease.owner != "" && now < lease.until
	for i, name := range panelNames {
		l, slot := f.panelLaneFor(fx, i)
		if l == nil {
			rows[name] = map[string]any{"state": "unverified-or-not-opted-in"}
			continue
		}
		rows[name] = map[string]any{"state": "verified", "mode": l.mode, "min": l.proof.Min,
			"max": l.proof.Max, "value": l.value, "ready": owned && f.Running && l.started && l.pending == nil && now >= l.changed+l.proof.Hold && f.freshPanelByte(key, slot, l.value, now)}
	}
	return rows
}

// The caller already validated the exact applied patch, owner lease, expiry
// and revision. Require one fresh confirmed output byte as a compare-and-set.
func (f *Feature) editPanel(fx map[string]any, raw any, now float64) error {
	m, ok := raw.(map[string]any)
	name, _ := m["axis"].(string)
	mode, _ := m["mode"].(string)
	from, valid := strictManualInt(m["from"], 0, 255)
	l, slot := f.panelLaneFor(fx, panelIndex(name))
	if !ok || !valid || l == nil || !l.started || l.pending != nil || !f.Running || now < l.changed+l.proof.Hold ||
		from != l.value || (mode != "manual" && mode != "music") {
		return modkit.Bad("panel position unavailable")
	}
	key := manualTarget(fx)
	lease := f.manual.leases[key]
	if lease == nil || lease.releasing || lease.owner == "" || now >= lease.until || !f.freshPanelByte(key, slot, from, now) {
		return modkit.Bad("panel position requires a fresh matching output")
	}
	target := l.value
	if to, exists := m["target"]; exists {
		v, good := strictManualInt(to, l.proof.Min, l.proof.Max)
		if len(m) != 4 || !good || mode != "manual" || l.mode != "manual" {
			return modkit.Bad("panel target outside its verified absolute-position mode")
		}
		target = v
	} else if len(m) != 3 || mode == l.mode {
		return modkit.Bad("invalid panel mode change")
	}
	l.pending = &panelChange{owner: lease.owner, mode: mode, from: from, to: target}
	return nil
}
