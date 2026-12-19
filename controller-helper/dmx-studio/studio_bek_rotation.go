package dmxstudio

import (
	"math"
	"math/rand/v2"
)

// Owner-measured DW-8BLL at A016. A018 selects continuous head
// rotation; A019 is smoothing. A017 stays at its last position.
type bekRotation struct {
	panWait float64
	speed   [3]bekSpeed
}

type bekSpeed struct {
	value   int
	wait    float64
	reverse bool
	rng     *rand.PCG
}

func bekPanDelay(delta int) float64 {
	return 2 + 2*unit((math.Abs(float64(delta))-25)/210)
}

// Select from both available intervals without clamping a too-close
// command to the old position, even when already against a boundary.
func bekPanTarget(current int, event uint64) int {
	gap := 25 + int((event>>32)%11)
	lower := max(0, current-gap+1)
	upper := max(0, 235-(current+gap)+1)
	n := int(uint32(event) % uint32(lower+upper))
	if n < lower {
		return n
	}
	return current + gap + n - lower
}

func (b *bekRotation) pan(fr *showFrame, previous int) int {
	b.panWait = math.Max(0, b.panWait-fr.dt)
	if b.panWait > 1e-9 || !fr.fresh || !fr.response.motion {
		return previous
	}
	target := bekPanTarget(previous, fr.response.event)
	// Keep the 2–4 s distance floor and vary the rest by up to
	// three seconds. Once eligible, wait for the next bass attack.
	extra := 3 * float64(fr.response.event>>48) / 65535
	b.panWait = bekPanDelay(target-previous) + extra
	return target
}

func (s *bekSpeed) tick(fr *showFrame, i int) int {
	s.wait -= fr.dt
	if s.wait > 1e-9 {
		return s.value
	}
	if s.rng == nil {
		s.rng = rand.NewPCG(fr.response.event, uint64(i+11))
		s.reverse = i == 2
	} else if s.rng.Uint64()%5 == 0 {
		s.reverse = !s.reverse
	}
	// Stay away from the unmeasured midpoint of the head channel.
	// A020/021 have separate 128..190 and reversed 192..255 branches.
	speed := .09 + .12*fr.response.level
	switch fr.driveSection() {
	case "build":
		speed = .35 + .32*fr.look.build
	case "drop":
		speed = .72 + .23*fr.response.bass
	}
	if !fr.fresh {
		speed = .08
	}
	speed = math.Min(.96, speed*(.86+.28*float64(s.rng.Uint64()%101)/100))
	s.wait = 1 + float64(s.rng.Uint64()%2001)/1000
	if i == 0 {
		s.value = int(math.Round(126 * speed))
		if s.reverse {
			s.value = 255 - s.value
		}
	} else if s.reverse {
		s.value = 255 - int(math.Round(63*speed))
	} else {
		s.value = 128 + int(math.Round(62*speed))
	}
	return s.value
}

func (f *Feature) usesBekRotation(fx map[string]any) bool {
	return studioOwnsLights(f.Config) && f.Config["showStyle"] == "energetic" && fx["profile"] == panelProfile && fx["motionEnabled"] == true && f.verifiedBekHeadCommand()
}

func bekStationaryPanel(fx map[string]any, i int) int {
	key := [2]string{"parkPanelPan", "parkPanelTilt"}[i]
	if v, ok := fx[key]; ok {
		return max(0, min(127, int(num(v))))
	}
	return 64
}

// Called after profile rendering and before manual/individual controls.
// Never pass a rotation byte back into the stored position solver.
func (f *Feature) renderBekRotation(fr *showFrame, fx map[string]any, frame []byte) {
	if fr == nil || !fr.music || !f.usesBekRotation(fx) {
		return
	}
	key := manualTarget(fx)
	addr := key.Address - 1
	p := f.perf.pos[showKey(fx)]
	rotation := &p.bek.rotation
	_, held := f.manual.heldHeads[key]
	enabled := f.Running && (fr.fresh || fr.drift > 0) && !held && f.manual.leases[key] == nil && f.manual.autoHeads[key] == nil && p.manualReturn <= 0
	channels := f.customProfiles[panelProfile]
	for i, offset := range [...]int{2, 4, 5} {
		value := 0
		if i != 0 {
			value = bekStationaryPanel(fx, i-1)
		}
		if enabled && channels[offset].Max == 255 {
			value = rotation.speed[i].tick(fr, i)
		} else {
			rotation.speed[i] = bekSpeed{}
		}
		frame[addr+offset] = byte(min(value, channels[offset].Max))
	}
	f.perf.pos[showKey(fx)] = p
}
