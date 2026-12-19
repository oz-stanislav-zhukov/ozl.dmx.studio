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
	section string
	reverse bool
	rng     *rand.PCG
}

// A longer throw rests longer; chance (0..1) varies the rest of the span.
func (t tuning) panDelay(delta int, chance float64) float64 {
	low, high := t.span("bek.pan.waitMin", "bek.pan.waitMax")
	return low + (high-low)*(.4*unit((math.Abs(float64(delta))-25)/210)+.6*chance)
}

// Select from both available intervals without clamping a too-close
// command to the old position, even when already against a boundary.
func (t tuning) panTarget(current int, event uint64) int {
	short, long := t.span("bek.pan.stepMin", "bek.pan.stepMax")
	from, to := t.span("bek.pan.from", "bek.pan.to")
	first, last := int(from), min(235, int(to))
	gap := int(short) + int((event>>32)%uint64(int(long)-int(short)+1))
	lower := max(0, min(current-gap, last)-first+1)
	upper := max(0, last-max(current+gap, first)+1)
	if lower+upper == 0 {
		return current
	}
	n := int(uint32(event) % uint32(lower+upper))
	if n < lower {
		return first + n
	}
	return max(current+gap, first) + n - lower
}

func (b *bekRotation) pan(fr *showFrame, previous int) int {
	b.panWait = math.Max(0, b.panWait-fr.dt)
	if b.panWait > 1e-9 || !fr.fresh || !fr.response.motion {
		return previous
	}
	target := fr.tune.panTarget(previous, fr.response.event)
	// Once eligible, wait for the next bass attack.
	b.panWait = fr.tune.panDelay(target-previous, float64(fr.response.event>>48)/65535)
	return target
}

func (s *bekSpeed) tick(fr *showFrame, i int) int {
	s.wait -= fr.dt
	section := fr.spinSection()
	if section != s.section {
		s.section = section
		s.wait = math.Min(s.wait, fr.tune.at("bek.spin.lag"))
	}
	if s.wait > 1e-9 {
		return s.value
	}
	if s.rng == nil {
		s.rng = rand.NewPCG(fr.response.event, uint64(i+11))
		s.reverse = i == 2
	} else {
		chance := fr.tune.at("bek.spin.reverse")
		if section == "drop" {
			chance = fr.tune.at("bek.spin.dropReverse")
		}
		if float64(s.rng.Uint64()%100) < chance {
			s.reverse = !s.reverse
		}
	}
	// Stay away from the unmeasured midpoint of the head channel.
	// A020/021 have separate 128..190 and reversed 192..255 branches.
	part := "bek.panel."
	if i == 0 {
		part = "bek.head."
	}
	speed, top := fr.tune.at(part+"calm")/100+.12*fr.response.level, .96
	switch section {
	case "build":
		speed = fr.tune.at(part+"build")/100 + .32*fr.look.build
		top = math.Max(top, fr.tune.at(part+"build")/100)
	case "drop":
		speed = fr.tune.at(part+"drop")/100 + .23*fr.response.bass
		top = math.Max(top, fr.tune.at(part+"drop")/100)
	}
	if !fr.fresh {
		speed = .08
	}
	vary := fr.tune.at("bek.spin.vary") / 100
	speed = math.Min(top, speed*(1-vary+2*vary*float64(s.rng.Uint64()%101)/100))
	short, long := fr.tune.span("bek.spin.holdMin", "bek.spin.holdMax")
	s.wait = short + (long-short)*float64(s.rng.Uint64()%2001)/2000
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
	fr = f.lookFrame(fr, fx)
	key := manualTarget(fx)
	addr := key.Address - 1
	p := f.perf.pos[showKey(fx)]
	rotation := &p.bek.rotation
	_, held := f.manual.heldHeads[key]
	lease := f.manual.leases[key]
	live := f.Running && (fr.fresh || fr.drift > 0) && p.manualReturn <= 0
	whole := !held && lease == nil && f.manual.autoHeads[key] == nil
	channels := f.customProfiles[panelProfile]
	for i, offset := range [...]int{2, 4, 5} {
		value := 0
		if i != 0 {
			value = bekStationaryPanel(fx, i-1)
		}
		if live && (whole || lease != nil && lease.follow[offset]) && channels[offset].Max == 255 {
			value = rotation.speed[i].tick(fr, i)
		} else {
			rotation.speed[i] = bekSpeed{}
		}
		frame[addr+offset] = byte(min(value, channels[offset].Max))
	}
	f.perf.pos[showKey(fx)] = p
}
