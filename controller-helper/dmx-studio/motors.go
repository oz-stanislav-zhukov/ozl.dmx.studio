package dmxstudio

import "math"

// Smooth position commands independently from audio envelopes: hits may change
// brightness, but must never reverse motors by changing their travel amplitude.
// Limit acceleration as well as velocity, and suppress quantization chatter on
// 8-bit fixtures without dropping fine-channel precision for other profiles.
func motorStep(position, velocity, target, speed, dt float64) (float64, float64) {
	if dt <= 0 {
		return position, velocity
	}
	distance := target - position
	desired := math.Max(-speed, math.Min(speed, distance*3))
	velocity = slewTo(velocity, desired, speed*3*dt)
	step := velocity * dt
	if step*distance > 0 && math.Abs(step) > math.Abs(distance) {
		return target, 0
	}
	return math.Max(0, math.Min(65535, position+step)), velocity
}

func motorByte(position float64, previous int) int {
	value := position / 256
	if math.Abs(value-float64(previous)) < .75 {
		return previous
	}
	return int(math.Max(0, math.Min(255, math.Round(value))))
}

func (f *Feature) fineMotorSources(profile string) (pan, tilt bool) {
	for _, source := range Profiles[profile] {
		pan = pan || source == "panFine"
		tilt = tilt || source == "tiltFine"
	}
	for _, channel := range f.customProfiles[profile] {
		pan = pan || channel.Source == "panFine"
		tilt = tilt || channel.Source == "tiltFine"
	}
	return
}

// A fixture reported gear chatter even in its own onboard program. Lighting
// remains usable with its axes parked; movement requires an explicit opt-in.
func (f *Feature) parkBekboes(fx map[string]any, values map[string]int) map[string]int {
	if pyStr(fx["profile"]) != "BEKBOES DW-8BLL 18CH" {
		return values
	}
	if enabled, _ := fx["motionEnabled"].(bool); enabled {
		return values
	}
	out := make(map[string]int, len(values))
	for k, v := range values {
		out[k] = v
	}
	parked := func(key string, limit int) int {
		if v, ok := fx[key]; ok {
			return max(0, min(limit, int(num(v))))
		}
		return 128
	}
	p, t, pp, pt := parked("parkPan", 235), parked("parkTilt", 255), parked("parkPanelPan", 255), parked("parkPanelTilt", 255)
	out["pan"], out["tilt"], out["panFine"], out["tiltFine"], out["panelPan"], out["panelTilt"] = p, t, 0, 0, pp, pt
	f.perf.pos[showKey(fx)] = showPos{pan: float64(p * 256), tilt: float64(t * 256), panelPan: float64(pp), panelTilt: float64(pt), panByte: p, tiltByte: t, panelPanByte: pp, panelTiltByte: pt}
	return out
}
