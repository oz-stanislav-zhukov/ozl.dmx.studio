package dmxstudio

import (
	"math"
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

func (f *Feature) setRawChannels(spec fixtureManualSpec, m *fixtureManualLease, raw any, now float64) error {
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
	for i, v := range next {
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
	if m == nil || m.releasing || now >= m.until || len(m.raw) == 0 || len(frame) != 512 {
		return
	}
	spec, ok := f.fixtureManualSpec(fx)
	if !ok {
		return
	}
	for i, v := range m.raw {
		frame[key.Address-1+i] = byte(v)
	}
	follow := func(field string, ch manualChannel) {
		v, held := m.raw[ch.index-(key.Address-1)]
		if !held {
			return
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
