package dmxstudio

import (
	"strconv"

	"github.com/Cd1s/EngineX-OS/docs/mods/src/modkit"
)

// Keys played over the show: the fixture stays in Auto and only the pressed
// channels carry the owner's byte. A held key is repeated by Studio, so a lost
// connection lets go of it by itself.
const mixHoldSeconds = 2.5

type mixByte struct {
	value int
	until float64
}

func (f *Feature) mixChannels(key manualFixture, raw any, now float64) error {
	m := f.manual.leases[key]
	if !f.Running || m != nil && !m.releasing && now < m.until {
		return modkit.Bad("keys play over a running show in Auto only")
	}
	values, ok := raw.(map[string]any)
	caps := f.rawChannelCaps(key)
	if !ok || len(values) == 0 || len(values) > len(caps) {
		return modkit.Bad("channels must be an object of fader values")
	}
	next := make(map[int]int, len(values))
	for name, value := range values {
		n, err := strconv.Atoi(name)
		if err != nil || n < 1 || n > len(caps) || strconv.Itoa(n) != name {
			return modkit.Bad("unknown fixture channel %s", name)
		}
		if value == nil {
			next[n-1] = -1
			continue
		}
		v, valid := strictManualInt(value, 0, 255)
		if !valid {
			return modkit.Bad("channel %s needs a whole number from 0 to 255", name)
		}
		next[n-1] = min(v, caps[n-1])
	}
	if f.manual.mix == nil {
		f.manual.mix = map[manualFixture]map[int]mixByte{}
	}
	if f.manual.mix[key] == nil {
		f.manual.mix[key] = map[int]mixByte{}
	}
	for i, v := range next {
		if v < 0 {
			delete(f.manual.mix[key], i)
		} else {
			f.manual.mix[key][i] = mixByte{v, now + mixHoldSeconds}
		}
	}
	return nil
}

func (f *Feature) renderMix(fx map[string]any, frame []byte, now float64) {
	key := manualTarget(fx)
	held := f.manual.mix[key]
	if len(held) == 0 || len(frame) != 512 {
		return
	}
	if m := f.manual.leases[key]; m != nil && !m.releasing {
		delete(f.manual.mix, key)
		return
	}
	for i, b := range held {
		if now >= b.until {
			delete(held, i)
			continue
		}
		frame[key.Address-1+i] = byte(b.value)
		if i > 1 {
			continue
		}
		// The show carries a motor on from where the key left it.
		p, ok := f.perf.pos[showKey(fx)]
		if !ok {
			continue
		}
		if i == 0 {
			p.pan, p.panV, p.panByte = float64(b.value*256), 0, b.value
		} else {
			p.tilt, p.tiltV, p.tiltByte = float64(b.value*256), 0, b.value
		}
		p.recall = true
		f.perf.pos[showKey(fx)] = p
	}
}
