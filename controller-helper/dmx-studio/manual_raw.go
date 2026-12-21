package dmxstudio

import (
	"math"
	"slices"
	"strconv"

	"github.com/Cd1s/EngineX-OS/docs/mods/src/modkit"
)

// Raw faders: while the owner holds a fixture in Manual, any of its channels
// takes the exact byte of its fader, like a hardware desk. Only the channel's
// own cap from the profile applies (BEKBOES pan 235). The bytes live in the
// lease, so release, expiry, Stop and a patch edit drop all of them.
func (f *Feature) rawChannelCaps(key manualFixture) []int {
	channels := f.customProfiles[key.Profile]
	caps := make([]int, len(channels))
	for i, ch := range channels {
		caps[i] = ch.Max
		if caps[i] <= 0 {
			caps[i] = 255
		}
	}
	return caps
}

func (f *Feature) setRawChannels(fx map[string]any, spec fixtureManualSpec, m *fixtureManualLease, raw any) error {
	values, ok := raw.(map[string]any)
	caps := f.rawChannelCaps(spec.fixture)
	if !ok || len(values) == 0 || len(values) > len(caps) {
		return modkit.Bad("channels must be an object of fader values")
	}
	next := make(map[int]int, len(values))
	for name, value := range values {
		n, err := strconv.Atoi(name)
		if err != nil || n < 1 || n > len(caps) || strconv.Itoa(n) != name {
			return modkit.Bad("unknown fixture channel %s", name)
		}
		if value == "auto" { // let the show drive it
			if !slices.Contains(f.autoChannels(fx), n) {
				return modkit.Bad("the show does not drive channel %s", name)
			}
			next[n-1] = -2
			continue
		}
		if value == nil { // hand the channel back to its source
			next[n-1] = -1
			continue
		}
		v, valid := strictManualInt(value, 0, 255)
		if !valid {
			return modkit.Bad("channel %s needs a whole number from 0 to 255", name)
		}
		next[n-1] = min(v, caps[n-1])
	}
	if m.raw == nil {
		m.raw = map[int]int{}
	}
	if m.follow == nil {
		m.follow = map[int]bool{}
	}
	for i, v := range next {
		if v == -2 {
			if !m.follow[i] {
				f.seedShowAxis(fx, i, m)
			}
			m.follow[i] = true
			delete(m.raw, i)
			continue
		}
		delete(m.follow, i)
		if v < 0 {
			delete(m.raw, i)
		} else {
			m.raw[i] = v
		}
	}
	return nil
}

// The last word on the frame. The lease state follows the faders, so that a
// release fades or travels from what the fixture was really told.
func (f *Feature) renderRawChannels(fx map[string]any, frame []byte, now float64) {
	key := manualTarget(fx)
	m := f.manual.leases[key]
	if m == nil || m.releasing || now >= m.until || len(m.raw)+len(m.follow) == 0 || len(frame) != 512 {
		return
	}
	spec, ok := f.fixtureManualSpec(fx)
	if !ok {
		return
	}
	set := make(map[int]int, len(m.raw)+len(m.follow))
	for i := range m.follow {
		if i < len(m.show) {
			set[i] = int(m.show[i])
		}
	}
	for i, v := range m.raw {
		set[i] = v
	}
	for i, v := range set {
		frame[key.Address-1+i] = byte(v)
	}
	rotates := f.usesBekRotation(fx)
	follow := func(field string, ch manualChannel) {
		offset := ch.index - (key.Address - 1)
		v, held := set[offset]
		if !held {
			return
		}
		if rotates && v >= 128 && (offset == 4 || offset == 5) {
			// A speed byte is not a place to rest: letting go stops the panel.
			v = bekStationaryPanel(fx, offset-4)
		}
		if ch.motor {
			if delta := math.Abs(float64(v - m.motorByte[field])); delta > 0 {
				if f.manual.positionAfter == nil {
					f.manual.positionAfter = map[manualFixture]float64{}
				}
				f.manual.positionAfter[key] = math.Max(f.manual.positionAfter[key], now+bekTravelSeconds(0, delta))
			}
			m.motorByte[field], m.velocity[field], m.motorWritten[field] = v, 0, true
		}
		m.target[field], m.level[field] = v, float64(v)
	}
	for field, ch := range spec.channels {
		follow(field, ch)
	}
	for field, ch := range spec.hold {
		follow(field, ch)
	}
}

func (m *fixtureManualLease) rawHeld() []int {
	held := []int{}
	if m != nil && !m.releasing {
		for i := 0; i < 512 && len(held) < len(m.raw); i++ {
			if _, ok := m.raw[i]; ok {
				held = append(held, i+1)
			}
		}
	}
	return held
}

func (m *fixtureManualLease) following() []int {
	out := []int{}
	if m != nil && !m.releasing {
		for i := range m.follow {
			out = append(out, i+1)
		}
	}
	slices.Sort(out)
	return out
}

// What the applied show drives and one channel can be left to: ordinary light,
// motors, and the optics the owner armed in the show settings.
func (f *Feature) autoChannels(fx map[string]any) []int {
	out := []int{}
	switch pyStr(fx["profile"]) {
	case spiderShowProfile:
		out = append(out, 1, 2, 3, 5, 6, 7, 8, 9, 10, 11, 12)
	case panelProfile:
		if fx["motionEnabled"] == true {
			if f.usesBekRotation(fx) {
				out = append(out, 1, 3, 5, 6)
			} else {
				out = append(out, 1, 2, 5, 6)
			}
		}
		out = append(out, 7, 9, 10, 11, 12)
		if f.Config["showProgram"] == "music" {
			if f.Config["showLasers"] == true {
				out = append(out, 13, 14, 15, 16)
			}
			if f.Config["showYellowStrobe"] == true {
				out = append(out, 17)
			}
		}
	case strobeProfile:
		out = append(out, 1, 2, 3, 4)
		if f.Config["showProgram"] == "music" && f.Config["showStrobe"] == true {
			out = append(out, 5)
		}
	}
	return out
}

// The solver kept moving behind the lease. It must carry on from the byte the
// fixture really has, or the axis would jump to a hidden place.
func (f *Feature) seedShowAxis(fx map[string]any, offset int, m *fixtureManualLease) {
	p, ok := f.perf.pos[showKey(fx)]
	if !ok {
		return
	}
	switch offset {
	case 0:
		if v, ok := m.motorByte["pan"]; ok {
			p.pan, p.panV, p.panByte = float64(v*256), 0, v
		}
	case 1:
		if v, ok := m.motorByte["tilt"]; ok {
			p.tilt, p.tiltV, p.tiltByte = float64(v*256), 0, v
		}
	}
	p.recall = true
	f.perf.pos[showKey(fx)] = p
}
