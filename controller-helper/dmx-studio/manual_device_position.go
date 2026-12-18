package dmxstudio

import (
	"math"

	"github.com/Cd1s/EngineX-OS/docs/mods/src/modkit"
)

const (
	devicePositionFresh      = .25
	devicePositionCapture    = .6
	devicePositionMargin     = 2
	devicePositionSettleBase = .45
)

var devicePositionAxes = [...]string{"pan", "tilt"}

type devicePositionTarget struct {
	field       string
	from, value int
}

func deviceAxis(field string) bool {
	return field == "pan" || field == "tilt"
}

func devicePositionSupported(spec fixtureManualSpec) bool {
	if !spec.directHead {
		return false
	}
	for _, axis := range devicePositionAxes {
		if ch, ok := spec.channels[axis]; ok && ch.motor && ch.limit.Max-ch.limit.Min > 2*devicePositionMargin {
			return true // exact map and bounded operating window
		}
	}
	return false
}

func (f *Feature) devicePositionFrame(spec fixtureManualSpec, signature string, now float64) []byte {
	age := now - f.lastOutputAt
	if !f.Running || f.lastOutputAt < 0 || !(age >= 0 && age <= devicePositionFresh) ||
		f.manual.ready == "" || f.manual.ready != f.manual.revision || signature != f.lastOutputSignature {
		return nil
	}
	uni := spec.fixture.Universe
	current, sent := f.frames[uni], f.lastOutputFrames[uni]
	if len(current) != 512 || len(sent) != 512 {
		return nil
	}
	foundRoute := false
	for _, route := range f.Routes {
		if route.adapter != nil && int(num(route.output["universe"])) == uni {
			foundRoute = true
			break
		}
	}
	if !foundRoute {
		return nil
	}
	for _, field := range devicePositionAxes {
		ch, exists := spec.channels[field]
		if !exists {
			ch, exists = spec.hold[field]
		}
		if !exists || !ch.motor || sent[ch.index] != current[ch.index] {
			return nil
		}
		if spec.fixture.Profile == "BEKBOES DW-8BLL 18CH" && field == "pan" && sent[ch.index] > 235 {
			return nil
		}
	}
	return sent
}

func devicePositionRange(spec fixtureManualSpec, field string, frame []byte) (manualRange, int, bool) {
	ch, exists := spec.channels[field]
	if !deviceAxis(field) || !exists || !ch.motor || len(frame) != 512 {
		return manualRange{}, 0, false
	}
	rangeLimit := manualRange{Min: ch.limit.Min + devicePositionMargin, Max: ch.limit.Max - devicePositionMargin}
	prev := int(frame[ch.index])
	if rangeLimit.Max <= rangeLimit.Min || prev > 235 && spec.fixture.Profile == panelProfile && field == "pan" {
		return manualRange{}, 0, false
	}
	return rangeLimit, prev, true
}

func (f *Feature) devicePositionStatus(spec fixtureManualSpec, m *fixtureManualLease, signature string, now float64) map[string]any {
	if !devicePositionSupported(spec) {
		return nil
	}
	active := m != nil && m.deviceMotion && !m.releasing && now < m.until
	frame := f.devicePositionFrame(spec, signature, now)
	ready := len(frame) == 512
	ranges := map[string]manualRange{}
	if ready {
		for _, field := range devicePositionAxes {
			lim, _, ok := devicePositionRange(spec, field, frame)
			if ok {
				ranges[field] = lim
			}
		}
	}
	writable := active && ready && len(ranges) > 0 && m.positionTarget == nil &&
		now >= m.positionReadyAt && now >= f.manual.positionAfter[spec.fixture]
	return map[string]any{"active": active, "capture": ready, "ready": writable, "ranges": ranges}
}

func (f *Feature) queueDevicePosition(spec fixtureManualSpec, m *fixtureManualLease, values map[string]int, from int, signature string, now float64) error {
	if !m.deviceMotion || m.positionTarget != nil || len(values) != 1 ||
		now < m.positionReadyAt || now < f.manual.positionAfter[spec.fixture] {
		return modkit.Bad("device position unavailable; wait for the fixture to settle")
	}
	frame := f.devicePositionFrame(spec, signature, now)
	for field, value := range values {
		bound, previous, ok := devicePositionRange(spec, field, frame)
		if !ok || previous != from || m.motorByte[field] != from || value < bound.Min || value > bound.Max || value == from {
			return modkit.Bad("device position unavailable or outside its applied range")
		}
		m.positionTarget = &devicePositionTarget{field: field, from: from, value: value}
	}
	return nil
}

// A Manual lease taken before the first confirmed DMX frame still controls
// colour. It cannot move any motor until a later frame can be safely captured.
func (f *Feature) acquireDirectPosition(spec fixtureManualSpec, m *fixtureManualLease, now float64) {
	if m.deviceMotion || m.releasing || !devicePositionSupported(spec) || !f.Running { return }
	patch, _ := objects(f.Config["patch"])
	frame:=f.devicePositionFrame(spec,patchSignature(patch),now)
	if len(frame)!=512 {return}
	for _,field:=range devicePositionAxes {
		ch,ok:=spec.channels[field]
		if !ok || !ch.motor {continue}
		value:=int(frame[ch.index])
		m.motorByte[field],m.level[field],m.velocity[field]=value,float64(value),0
	}
	m.deviceMotion,m.positionReadyAt=true,now+devicePositionCapture
}

func (f *Feature) applyDevicePosition(spec fixtureManualSpec, m *fixtureManualLease, now float64) {
	step := m.positionTarget
	m.positionTarget = nil
	if step == nil || !m.deviceMotion || m.releasing || now >= m.until {
		return
	}
	patch, _ := objects(f.Config["patch"])
	frame := f.devicePositionFrame(spec, patchSignature(patch), now)
	bound, prior, ok := devicePositionRange(spec, step.field, frame)
	if !ok || prior != step.from || m.motorByte[step.field] != prior || step.value < bound.Min || step.value > bound.Max {
		return // no replay after a stale, changed or stopped frame
	}
	m.level[step.field], m.velocity[step.field], m.motorByte[step.field] = float64(step.value), 0, step.value
	if f.manual.positionAfter == nil {
		f.manual.positionAfter = make(map[manualFixture]float64)
	}
	// Same conservative rate budget as ordinary Manual, enforced between
	// discrete targets rather than by stepping the fixture. No sensor is read.
	delta := math.Abs(float64(step.value - prior))
	f.manual.positionAfter[spec.fixture] = now + devicePositionSettleBase + delta/manualMotorRate
}

func (m *fixtureManualLease) holdDevicePosition(field string, ch manualChannel, frame []byte) bool {
	if !m.deviceMotion || !deviceAxis(field) {
		return false
	}
	if previous, ok := m.motorByte[field]; ok {
		frame[ch.index] = byte(previous)
	}
	return true
}
