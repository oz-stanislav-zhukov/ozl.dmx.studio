package dmxstudio

import (
	"math"
	"slices"
)

// Input band values are dB-compressed by the PCM analyzer. Use a robust
// recent musical window instead of interpreting a narrow midrange as bytes.
// This tracker is private to one bound light field and lives only in its lease.
type manualSourceResponse struct {
	source       string
	ring         [64]float64
	cursor, used int
	elapsed      float64
	lo, hi       float64
	valid        bool
	hitHold      float64
}

func (r *manualSourceResponse) next(x, dt float64) float64 {
	dt = math.Max(0, math.Min(.1, dt))
	x = unit(x)
	if r.source == "hit" {
		// The input is the tap's transient detector, not BPM or a bass proxy.
		// Let a real onset last long enough to see on ordinary LED dimmers.
		if x >= .75 {
			r.hitHold = .24
		} else {
			r.hitHold = math.Max(0, r.hitHold-dt)
		}
		if r.hitHold > 0 {
			return 1
		}
		if x < .07 {
			return 0
		}
		return x
	}
	r.elapsed += dt
	if r.used == 0 || r.elapsed >= .05 {
		r.elapsed = math.Mod(r.elapsed, .05)
		r.ring[r.cursor] = x
		r.cursor = (r.cursor + 1) % len(r.ring)
		r.used = min(r.used+1, len(r.ring))
		if r.used >= 12 && r.cursor%4 == 0 {
			values := r.ring // local fixed array; no per-frame allocation
			slices.Sort(values[:r.used])
			lo, hi := values[(r.used-1)/10], values[(r.used-1)*9/10]
			if !r.valid {
				r.lo, r.hi, r.valid = lo, hi, true
			} else {
				// Avoid recalibrating an entire groove on a single transient.
				r.lo += .35 * (lo - r.lo)
				r.hi += .35 * (hi - r.hi)
			}
		}
	}
	if x <= .045 {
		return 0
	}
	span := r.hi - r.lo
	if !r.valid || span <= .03 {
		return x // Stable tone/no motion, never amplify tiny meter noise.
	}
	strength := unit((span - .03) / .055)
	stretched := smooth01(unit((x - r.lo) / span))
	return x + strength*(stretched-x)
}
