package dmxstudio

func positionSource(source string) bool {
	switch source {
	case "pan", "panFine", "tilt", "tiltFine", "panelPan", "panelTilt":
		return true
	}
	return false
}
func (f *Feature) fixtureChannels(name string) []profileChannel {
	if channels, ok := f.customProfiles[name]; ok {
		return channels
	}
	out := make([]profileChannel, 0, len(Profiles[name]))
	for _, source := range Profiles[name] {
		out = append(out, profileChannel{Source: source, Max: 255})
	}
	return out
}
func (f *Feature) darkFrames() map[int][]byte {
	frames := map[int][]byte{}
	outputs, _ := objects(f.Config["outputs"])
	for _, route := range outputs {
		frames[int(num(route["universe"]))] = make([]byte, 512)
	}
	patch, _ := objects(f.Config["patch"])
	known := patchSignature(patch) == f.lastOutputSignature
	for _, fx := range patch {
		u, addr := int(num(fx["universe"])), int(num(fx["address"]))-1
		if frames[u] == nil {
			frames[u] = make([]byte, 512)
		}
		pan, tilt := int(num(f.Config["pan"])), int(num(f.Config["tilt"]))
		safe := f.parkBekboes(fx, map[string]int{"pan": pan >> 8, "panFine": pan & 255, "tilt": tilt >> 8, "tiltFine": tilt & 255, "panelPan": 128, "panelTilt": 128})
		for i, ch := range f.fixtureChannels(pyStr(fx["profile"])) {
			if !positionSource(ch.Source) {
				continue
			}
			value := safe[ch.Source]
			if old := f.lastOutputFrames[u]; known && len(old) == 512 {
				value = int(old[addr+i])
			}
			if value >= 128 && (i == 4 || i == 5) && f.usesBekRotation(fx) {
				// A speed is not a position to hold on blackout.
				value = bekStationaryPanel(fx, i-4)
			}
			frames[u][addr+i] = byte(max(0, min(ch.Max, value)))
		}
	}
	return frames
}
func (f *Feature) seedShowMotors() {
	f.perf = newShowEngine()
	patch, _ := objects(f.Config["patch"])
	sig := patchSignature(patch)
	f.perf.reset(sig)
	if sig != f.lastOutputSignature {
		return
	}
	for _, fx := range patch {
		frame := f.lastOutputFrames[int(num(fx["universe"]))]
		if len(frame) != 512 {
			continue
		}
		values := map[string]int{"panelPan": 128, "panelTilt": 128}
		addr := int(num(fx["address"])) - 1
		for i, ch := range f.fixtureChannels(pyStr(fx["profile"])) {
			if positionSource(ch.Source) {
				values[ch.Source] = int(frame[addr+i])
			}
		}
		p, t, pp, pt := values["pan"], values["tilt"], values["panelPan"], values["panelTilt"]
		f.perf.pos[showKey(fx)] = showPos{pan: float64(p*256 + values["panFine"]), tilt: float64(t*256 + values["tiltFine"]), panelPan: float64(pp), panelTilt: float64(pt), panByte: p, tiltByte: t, panelPanByte: pp, panelTiltByte: pt}
	}
}
