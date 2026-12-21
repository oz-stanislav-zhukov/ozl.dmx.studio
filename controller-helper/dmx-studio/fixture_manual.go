package dmxstudio

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"math"
	"strconv"

	"github.com/Cd1s/EngineX-OS/docs/mods/src/modkit"
)

const fixtureLeaseSeconds = 20.0

type manualFixture struct {
	Universe int    `json:"universe"`
	Address  int    `json:"address"`
	Profile  string `json:"profile"`
}

type manualRange struct {
	Min int `json:"min"`
	Max int `json:"max"`
}

type manualChannel struct {
	index int
	limit manualRange
	motor bool
}

type fixtureManualSpec struct {
	fixture   manualFixture
	directHead bool
	channels  map[string]manualChannel
	hold      map[string]manualChannel
	protected []int
}

type fixtureManualLease struct {
	deviceMotion       bool
	positionReadyAt    float64
	positionTarget     *devicePositionTarget
	token, owner       string
	until              float64
	last, fadeProgress float64
	releasing          bool
	target             map[string]int
	level              map[string]float64
	velocity           map[string]float64
	motorByte          map[string]int
	motorWritten       map[string]bool
	fadeLevel          map[string]float64
	audioResponse      map[string]*manualSourceResponse
	raw                map[int]int // channel offset -> fader byte
	follow             map[int]bool // channel offsets left to the show
	show               []byte // the show's own bytes behind this lease
}

type fixtureManualState struct {
	revision      string
	ready         string // revision of the frame, never presumed after a patch edit
	leases        map[manualFixture]*fixtureManualLease
	positionAfter map[manualFixture]float64
	autoHeads map[manualFixture]*directHeadAuto
	heldHeads map[manualFixture][2]int
	mix       map[manualFixture]map[int]mixByte // keys played over Auto
	looks     map[manualFixture]*lookHold       // light looks held by the owner
}

func manualNonce() string {
	var value [16]byte
	rand.Read(value[:])
	return hex.EncodeToString(value[:])
}

func (m *fixtureManualState) clear(revisionChange bool) {
	if revisionChange || m.revision == "" {
		m.revision = manualNonce()
		m.positionAfter = nil
	}
	m.ready = ""
	m.leases = nil
	m.autoHeads = nil
	m.heldHeads = nil
	m.mix = nil
	m.looks = nil
}

func manualTarget(fx map[string]any) manualFixture {
	return manualFixture{int(num(fx["universe"])), int(num(fx["address"])), pyStr(fx["profile"])}
}

var knownManualLayouts = map[string][]string{
	"LED Mini Spider 15CH Show": {
		"pan", "tilt", "intensity", "zero", "led1", "led2", "led3", "led4", "led5", "led6", "led7", "led8", "zero", "zero", "zero",
	},
	"BEKBOES DW-8BLL 18CH": {
		"pan", "tilt", "zero", "zero", "panelPan", "panelTilt", "intensity", "zero", "red", "green", "blue", "white",
		"laserRed1", "laserRed2", "laserGreen1", "laserGreen2", "yellowStrobe", "zero",
	},
	// Owner's map 2026-12-21: 6 is the built-in programs, 7 their speed.
	strobeProfile: {"intensity", "red", "green", "blue", "strobe", "zero", "zero"},
}

// Names alone are not proof of the channel map. A changed layout cannot
// turn a manual colour command into an optical, macro or reset channel.
func (f *Feature) fixtureManualSpec(fx map[string]any) (fixtureManualSpec, bool) {
	key := manualTarget(fx)
	layout, known := knownManualLayouts[key.Profile]
	actual := f.customProfiles[key.Profile]
	if !known || len(actual) != len(layout) || key.Address < 1 || key.Address+len(layout)-1 > 512 {
		return fixtureManualSpec{}, false
	}
	s := fixtureManualSpec{fixture: key, directHead: f.verifiedWholeHead(key.Profile), channels: map[string]manualChannel{}, hold: map[string]manualChannel{}}
	motion, _ := fx["motionEnabled"].(bool)
	for i, source := range layout {
		ch := actual[i]
		if ch.Source != source {
			return fixtureManualSpec{}, false
		}
		slot := key.Address - 1 + i
		switch source {
		case "intensity", "red", "green", "blue", "white":
			cap := min(ch.Max, int(clamp255(num(studioAutoValue(f.Config, source)))))
			s.channels[source] = manualChannel{index: slot, limit: manualRange{0, cap}}
		case "pan", "tilt":
			if f.Running && s.directHead {
				s.channels[source] = manualChannel{index: slot, limit: f.mainHeadRange(source, ch.Max), motor: true}
				continue
			}
			if !motion {
				continue
			}
			size := "width"
			if source == "tilt" {
				size = "height"
			}
			center, width := num(studioAutoValue(f.Config, source)), num(studioAutoValue(f.Config, size))
			low := max(0, int(math.Ceil((center-width)/256)))
			high := min(ch.Max, int(math.Floor((center+width)/256)))
			if width > 0 && high > low {
				s.channels[source] = manualChannel{index: slot, limit: manualRange{low, high}, motor: true}
			} else {
				s.hold[source] = manualChannel{index: slot, limit: manualRange{0, ch.Max}, motor: true}
			}
		case "panelPan", "panelTilt":
			if motion {
				s.hold[source] = manualChannel{index: slot, limit: manualRange{0, ch.Max}, motor: true}
			}
		case "led1", "led2", "led3", "led4", "led5", "led6", "led7", "led8":
			// These slots are independent LED dimmers in this exact Spider layout.
			// The separately clamped master remains the physical light limit.
			s.channels[source] = manualChannel{index: slot, limit: manualRange{0, ch.Max}}
		case "zero", "laserRed1", "laserRed2", "laserGreen1", "laserGreen2", "yellowStrobe", "strobe":
			s.protected = append(s.protected, slot)
		}
	}
	return s, true
}

func strictManualInt(raw any, lo, hi int) (int, bool) {
	v, ok := modkit.Float(raw)
	if !ok || math.IsNaN(v) || math.IsInf(v, 0) || v < float64(lo) || v > float64(hi) || math.Trunc(v) != v {
		return 0, false
	}
	return int(v), true
}

func (m *fixtureManualLease) release(now float64) {
	m.positionTarget = nil
	m.raw, m.follow = nil, nil
	m.token, m.owner, m.until = "", "", 0
	m.fadeProgress, m.last, m.releasing = 0, now, true
	m.fadeLevel = make(map[string]float64, len(m.level))
	for field, value := range m.level {
		m.fadeLevel[field] = value
	}
}

func (f *Feature) fixtureManualAction(req map[string]any, now float64) (any, error) {
	op, _ := req["op"].(string)
	if op != "takeover" && op != "update" && op != "release" && op != "auto" && op != "raw" && op != "mix" && op != "look" {
		return nil, modkit.Bad("unknown fixture manual operation")
	}
	wantsDeviceMotion, force := false, false
	var deviceFrom *int
	for k := range req {
		switch k {
		case "action", "op", "patchRevision", "fixture":
		case "leaseToken":
			if op == "takeover" || op == "mix" || op == "look" {
				return nil, modkit.Bad("takeover must not include a lease token")
			}
		case "values":
			if op != "update" {
				return nil, modkit.Bad("only update accepts fixture values")
			}
		case "channels":
			if op != "raw" && op != "mix" && op != "takeover" {
				return nil, modkit.Bad("this operation does not accept fixture channels")
			}
		case "axisDrive":
			mode, ok := req[k].(string)
			if op != "takeover" || !ok || mode != "fixture" {
				return nil, modkit.Bad("device axis drive requires a fresh Manual takeover")
			}
			wantsDeviceMotion = true
		case "look":
			if op != "look" {
				return nil, modkit.Bad("only look chooses a light look")
			}
		case "force":
			on, ok := req[k].(bool)
			if op != "takeover" || !ok {
				return nil, modkit.Bad("only takeover can be forced")
			}
			force = on
		case "panelPosition":
			if op != "update" || len(req) != 6 {
				return nil, modkit.Bad("panel position requires an exclusive update")
			}
		case "deviceTarget":
			target, ok := req[k].(map[string]any)
			from, valid := strictManualInt(target["from"], 0, 255)
			if op != "update" || !ok || len(target) != 1 || !valid {
				return nil, modkit.Bad("device position requires one expected prior axis byte")
			}
			deviceFrom = &from
		default:
			return nil, modkit.Bad("unknown fixture manual field %s", k)
		}
	}
	revision, _ := req["patchRevision"].(string)
	if revision == "" || revision != f.manual.revision {
		return nil, modkit.Bad("fixture patch changed; refresh the applied patch")
	}
	target, _ := req["fixture"].(map[string]any)
	u, goodU := strictManualInt(target["universe"], 1, 32768)
	a, goodA := strictManualInt(target["address"], 1, 512)
	name, goodName := target["profile"].(string)
	if len(target) != 3 || !goodU || !goodA || !goodName {
		return nil, modkit.Bad("invalid fixture identity")
	}
	key := manualFixture{u, a, name}
	patch, _ := objects(f.Config["patch"])
	signature := patchSignature(patch)
	var spec fixtureManualSpec
	var applied map[string]any
	found := false
	for _, fx := range patch {
		if manualTarget(fx) == key {
			applied = fx
			spec, found = f.fixtureManualSpec(fx)
			break
		}
	}
	if !found {
		return nil, modkit.Bad("fixture manual control is unavailable for this applied profile")
	}
	if op == "auto" {
		if err := f.requestDirectAuto(req, spec, signature, now); err != nil { return nil, err }
		return map[string]any{"applied": true, "fixture": key, "patchRevision": revision, "mode": "music"}, nil
	}
	if op == "look" {
		look, given := req["look"]
		if !given {
			return nil, modkit.Bad("look must be a name or null")
		}
		if err := f.holdLook(key, applied, look); err != nil {
			return nil, err
		}
		return map[string]any{"applied": true, "fixture": key, "patchRevision": revision, "look": look}, nil
	}
	if op == "mix" {
		if err := f.mixChannels(key, req["channels"], now); err != nil {
			return nil, err
		}
		return map[string]any{"applied": true, "fixture": key, "patchRevision": revision, "mode": "music"}, nil
	}
	m := f.manual.leases[key]
	if m != nil && !m.releasing && now >= m.until {
		m.release(now)
	}
	reply := map[string]any{"applied": true, "fixture": key, "patchRevision": revision, "mode": "manual"}
	if op == "takeover" && force && m != nil && !m.releasing {
		// The owner asked for a fixture whose lease was lost or sits in another
		// window: same state and bytes, new key.
		m.token, m.owner, m.until = manualNonce(), manualNonce(), now+fixtureLeaseSeconds
		reply["leaseToken"] = m.token
	} else if op == "takeover" {
		if m != nil {
			return nil, modkit.Bad("fixture is already controlled or returning to its scene")
		}
		frame := f.frames[u]
		if f.manual.ready != revision || len(frame) != 512 {
			return nil, modkit.Bad("current fixture values unavailable; wait for a frame")
		}
		motorFrameReady := devicePositionSupported(spec) && len(f.devicePositionFrame(spec, signature, now)) == 512
		if wantsDeviceMotion && !motorFrameReady {
			return nil, modkit.Bad("device position unavailable; wait for a confirmed output frame")
		}
		m = &fixtureManualLease{
			deviceMotion: motorFrameReady, positionReadyAt: now + devicePositionCapture,
			token: manualNonce(), owner: manualNonce(), last: now, until: now + fixtureLeaseSeconds,
			target: map[string]int{}, level: map[string]float64{}, velocity: map[string]float64{}, motorByte: map[string]int{}, motorWritten: map[string]bool{},
		}
		for field, ch := range spec.channels {
			value := int(frame[ch.index])
			m.target[field], m.level[field], m.motorByte[field] = value, float64(value), value
		}
		for field, ch := range spec.hold {
			value := int(frame[ch.index])
			if value >= 128 && (field == "panelPan" || field == "panelTilt") && f.usesBekRotation(applied) {
				value = bekStationaryPanel(applied, ch.index-(key.Address-1)-4)
			}
			m.level[field], m.motorByte[field] = float64(value), value
		}
		if p, ok := f.perf.pos[[2]int{u, a}]; ok {
			for field, speed := range map[string]float64{"pan": p.panV / 256, "tilt": p.tiltV / 256, "panelPan": p.panelPanV, "panelTilt": p.panelTiltV} {
				if _, exists := m.motorByte[field]; exists && (!m.deviceMotion || !deviceAxis(field)) {
					m.velocity[field] = math.Max(-manualMotorRate, math.Min(manualMotorRate, speed))
				}
			}
		}
		// Where the faders stand from the very first frame of Manual.
		if channels, given := req["channels"]; given {
			if err := f.setRawChannels(applied, spec, m, channels); err != nil {
				return nil, err
			}
		}
		if f.manual.leases == nil {
			f.manual.leases = map[manualFixture]*fixtureManualLease{}
		}
		f.manual.leases[key] = m
		reply["leaseToken"] = m.token
	} else {
		token, _ := req["leaseToken"].(string)
		if m == nil || m.releasing || len(token) != 32 || subtle.ConstantTimeCompare([]byte(token), []byte(m.token)) != 1 {
			return nil, modkit.Bad("fixture control lease is missing, expired or owned by another operator")
		}
		if op == "release" {
			m.release(now)
			reply["mode"] = "music"
			return reply, nil
		}
		if op == "raw" {
			if err := f.setRawChannels(applied, spec, m, req["channels"]); err != nil {
				return nil, err
			}
			m.until = now + fixtureLeaseSeconds
			reply["leaseOwnerId"], reply["leaseMs"] = m.owner, int(fixtureLeaseSeconds*1000)
			return reply, nil
		}
		if edit, exists := req["panelPosition"]; exists {
			if _, hasValues := req["values"]; hasValues || deviceFrom != nil {
				return nil, modkit.Bad("panel and ordinary values cannot be combined")
			}
			if err := f.editPanel(applied, edit, now); err != nil { return nil, err }
			m.until = now + fixtureLeaseSeconds
			reply["leaseOwnerId"], reply["leaseMs"] = m.owner, int(fixtureLeaseSeconds*1000)
			return reply, nil
		}
		raw, ok := req["values"].(map[string]any)
		if !ok || len(raw) > len(spec.channels) {
			return nil, modkit.Bad("fixture values must be an object of allowed controls")
		}
		check := make(map[string]int, len(raw))
		bound := f.manualAudioSources(key)
		for field, value := range raw {
			if bound[field] != "" {
				return nil, modkit.Bad("fixture control %s is unavailable while it follows an audio source", field)
			}
			channel, known := spec.channels[field]
			n, valid := strictManualInt(value, channel.limit.Min, channel.limit.Max)
			if !known || !valid {
				return nil, modkit.Bad("fixture control %s is unavailable or outside its applied range", field)
			}
			if deviceAxis(field) && (m.deviceMotion || f.Running && spec.directHead) && deviceFrom == nil {
				return nil, modkit.Bad("device position requires a deliberate single target")
			}
			check[field] = n
		}
		if deviceFrom != nil {
			if err := f.queueDevicePosition(spec, m, check, *deviceFrom, signature, now); err != nil {
				return nil, err
			}
		} else {
			for field, value := range check {
				m.target[field] = value
				if spec.channels[field].motor {
					m.motorWritten[field] = true
				}
			}
		}
		for field := range check {
			delete(m.raw, spec.channels[field].index-(key.Address-1))
		}
		m.until = now + fixtureLeaseSeconds
	}
	reply["leaseOwnerId"], reply["leaseMs"] = m.owner, int(fixtureLeaseSeconds*1000)
	return reply, nil
}

func (f *Feature) fixtureManualStatus(now float64) map[string]any {
	rows := make([]map[string]any, 0)
	patch, _ := objects(f.Config["patch"])
	signature := patchSignature(patch)
	for _, fx := range patch {
		spec, ok := f.fixtureManualSpec(fx)
		if !ok {
			continue
		}
		key := spec.fixture
		frame := f.frames[key.Universe]
		ready := f.manual.ready == f.manual.revision && f.manual.revision != "" && len(frame) == 512
		mode, motion := "music", false
		m := f.manual.leases[key]
		if m != nil && !m.releasing && now < m.until {
			mode = "manual"
		}
		values, ranges := map[string]int{}, map[string]manualRange{}
		for field, ch := range spec.channels {
			motion = motion || ch.motor
			ranges[field] = ch.limit
			if ready {
				values[field] = int(frame[ch.index])
			}
		}
		row := map[string]any{
			"id":      strconv.Itoa(key.Universe) + ":" + strconv.Itoa(key.Address),
			"fixture": key, "mode": mode, "values": values, "ranges": ranges,
			"allowed": map[string]bool{"capture": ready && m == nil, "release": mode == "manual", "write": mode == "manual", "motion": motion},
		}
		row["channelCaps"], row["channelsHeld"] = f.rawChannelCaps(key), m.rawHeld()
		row["channelsAuto"], row["channelsFollow"] = f.autoChannels(fx), m.following()
		row["looks"], row["look"] = f.availableLooks(fx), ""
		if h := f.heldLook(fx); h != nil {
			row["look"] = h.name
		}
		if a := f.autoHeadStatus(spec, signature, now); len(a) != 0 { row["autoHead"] = a }
		if p := f.panelStatus(fx, now); len(p) != 0 { row["panelAxes"] = p }
		row["motionPolicy"] = f.studioMotionReport(fx, spec, mode)
		if device := f.devicePositionStatus(spec, m, signature, now); len(device) > 0 {
			row["devicePosition"] = device
		}
		if audio := f.manualAudioStatus(spec, mode, ready); len(audio) > 0 {
			row["audio"] = audio
		}
		if mode == "manual" {
			row["leaseOwnerId"] = m.owner
			row["remainingMs"] = max(1, int((m.until-now)*1000))
		} else if m != nil {
			row["transitioning"] = true
		}
		rows = append(rows, row)
	}
	return map[string]any{"fixtures": rows, "isolatedLightBytes": true, "manualChannelAudio": 1, "manualAudioSourceCommit": 1, "manualDevicePosition": 1, "reviewedPanelAxes": 1, "directHeadManual": 1, "directHeadAuto": 1, "rawChannels": 1, "channelAuto": 1, "channelMix": 1, "manualForce": 1, "takeoverChannels": 1, "lookHold": 1}
}
