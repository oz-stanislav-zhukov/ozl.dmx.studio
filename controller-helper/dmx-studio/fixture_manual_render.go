package dmxstudio

import "math"

const (
	manualReturnSeconds = .52
	manualLightRate     = 460 // 8-bit counts/s; never beyond the applied master
	manualMotorRate     = 16  // coarse counts/s, below the Music cap
)

func (f *Feature) renderFixtureManual(fx map[string]any, frame []byte, now float64, show *showFrame) {
	key := manualTarget(fx)
	m := f.manual.leases[key]
	if m == nil {
		return
	}
	spec, valid := f.fixtureManualSpec(fx)
	if !valid || len(frame) != 512 {
		delete(f.manual.leases, key)
		return
	}
	if len(m.follow) != 0 {
		m.show = append(m.show[:0], frame[key.Address-1:key.Address-1+len(f.customProfiles[key.Profile])]...)
	}
	if !m.releasing && now >= m.until {
		m.release(now)
	}
	f.acquireDirectPosition(spec, m, now)
	f.applyDevicePosition(spec, m, now)
	dt := math.Max(0, math.Min(1/frameRate, now-m.last))
	m.last = now
	m.fadeProgress = math.Min(1, m.fadeProgress+dt/manualReturnSeconds)
	progress := smooth01(m.fadeProgress)
	fr := showFrame{fresh: true, dt: dt}
	motorPending := false
	var sources map[string]string
	var audio audioSnapshot
	if f.Running && !m.releasing {
		sources = f.manualAudioSources(key)
		if len(sources) > 0 {
			audio = f.audio.snapshot() // Read the existing tap only, never create it here.
		}
	}
	for field, ch := range spec.channels {
		raw := int(frame[ch.index])
		current := m.level[field]
		if ch.motor {
			if f.Running && spec.directHead && deviceAxis(field) && !m.deviceMotion {
				continue
			}
			if !m.holdDevicePosition(field, ch, frame) {
				motorPending = m.renderAxis(&fr, field, ch, frame) || motorPending
			}
			continue
		}
		target := float64(m.target[field])
		rate := float64(manualLightRate)
		if source := sources[field]; source != "" && isManualAudioField(field) {
			if level, fresh := liveManualAudioLevel(audio, source); fresh {
				if m.audioResponse == nil {
					m.audioResponse = make(map[string]*manualSourceResponse)
				}
				response := m.audioResponse[field]
				if response == nil || response.source != source {
					response = &manualSourceResponse{source: source}
					m.audioResponse[field] = response
				}
				target = float64(ch.limit.Max) * response.next(level, dt)
				// A full-brightness cycle still takes >600ms; this is dimming,
				// never a DMX strobe function or an unbounded binary gate.
				rate = 690
				if target > current {
					rate = 920
				}
			} else {
				delete(m.audioResponse, field)
			}
		} else {
			delete(m.audioResponse, field)
		}
		v := slewTo(current, target, rate*dt)
		if m.releasing {
			v = m.fadeLevel[field] + (float64(raw)-m.fadeLevel[field])*progress
		}
		v = math.Max(0, math.Min(float64(ch.limit.Max), v))
		m.level[field] = v
		frame[ch.index] = byte(math.Round(v))
	}
	for field, ch := range spec.hold {
		if !m.holdDevicePosition(field, ch, frame) {
			motorPending = m.renderAxis(&fr, field, ch, frame) || motorPending
		}
	}
	// The captured fixture never emits hardware macros/lasers/strobe. A
	// release does not set any of the global arming flags.
	for _, index := range spec.protected {
		frame[index] = 0
	}
	if !m.releasing || progress < 1 || (m.deviceMotion && now < f.manual.positionAfter[key]) {
		return
	}
	if m.deviceMotion {
		f.resumeHeadAtLastCommand(fx, m, now)
	}
	if show != nil {
		// The auto solver kept its own state while overridden. Seed it from
		// what this fixture was actually commanded, never from a hidden arc.
		positionKey := showKey(fx)
		p := f.perf.pos[positionKey]
		if _, ok := m.motorByte["pan"]; ok {
			p.pan, p.panV, p.panByte = m.level["pan"]*256, m.velocity["pan"]*256, m.motorByte["pan"]
		}
		if _, ok := m.motorByte["tilt"]; ok {
			p.tilt, p.tiltV, p.tiltByte = m.level["tilt"]*256, m.velocity["tilt"]*256, m.motorByte["tilt"]
		}
		if _, ok := m.motorByte["panelPan"]; ok {
			p.panelPan, p.panelPanV, p.panelPanByte = m.level["panelPan"], m.velocity["panelPan"], m.motorByte["panelPan"]
		}
		if _, ok := m.motorByte["panelTilt"]; ok {
			p.panelTilt, p.panelTiltV, p.panelTiltByte = m.level["panelTilt"], m.velocity["panelTilt"], m.motorByte["panelTilt"]
		}
		if m.deviceMotion {
			// Discard any destination computed behind a manual lease.
			p.bek = bekCircuits{}
			p.spider = spiderPoseState{}
			p.manualReturn, p.recall = .7, true
		}
		f.perf.pos[positionKey] = p
	} else if motorPending {
		return
	}
	delete(f.manual.leases, key)
}

func (m *fixtureManualLease) renderAxis(fr *showFrame, field string, ch manualChannel, frame []byte) bool {
	current := m.level[field]
	target := current // capture holds; setting an axis is a separate request
	if m.releasing {
		target = float64(frame[ch.index])
	} else if m.motorWritten[field] {
		target = float64(max(ch.limit.Min, min(ch.limit.Max, m.target[field])))
	}
	lo, hi := float64(ch.limit.Min), float64(ch.limit.Max)
	if m.releasing {
		lo, hi = math.Min(lo, target), math.Max(hi, target)
	}
	p, speed := fr.axis(current, m.velocity[field], target, manualMotorRate, lo, hi, true)
	m.level[field], m.velocity[field] = p, speed
	m.motorByte[field] = motorByte(p*256, m.motorByte[field])
	frame[ch.index] = byte(m.motorByte[field])
	return math.Abs(p-target) >= .7
}
