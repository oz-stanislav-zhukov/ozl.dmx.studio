package dmxstudio

import "math"

// audioPulseView describes an observed PCM pulse, not the track tempo or a
// deck downbeat. Half/double interpretations of the same audio are possible.
// It is diagnostic only and must never drive beatClock or fixture output.
type audioPulseView struct {
	State      string  `json:"state"`
	BPM        float64 `json:"bpm,omitempty"`
	Confidence float64 `json:"confidence"`
}

const (
	audioPulseWindowHz  = 100
	audioPulseMinPeriod = .30 // 200 observed pulses/min
	audioPulseMaxPeriod = .93 // about 65 observed pulses/min
	audioPulseHistory   = 20
)

// Published views are immutable. A new one is allocated only when the
// estimated value changes, not on every PCM block or status response.
var acquiringAudioPulse = &audioPulseView{State: "acquiring"}

type audioPulseDSP struct {
	power, previous, bed [3]float64 // full, low and mid stereo energy
	window, frames       int
	step, elapsed        float64
	lastEvent            float64
	events               [audioPulseHistory]float64
	count                int
	view                 *audioPulseView
}

func newAudioPulseDSP(rate uint32) audioPulseDSP {
	window := int(rate) / audioPulseWindowHz
	return audioPulseDSP{
		window: window, step: float64(window) / float64(rate),
		view: acquiringAudioPulse,
	}
}

// Collect fixed-duration windows irrespective of the capture callback batch
// size. Reuse the existing stereo filter powers, no additional FFT or PCM copy.
func (d *audioPulseDSP) push(full, low, mid, gateDB float64) {
	d.power[0] += full
	d.power[1] += low
	d.power[2] += mid
	d.frames++
	if d.frames < d.window {
		return
	}
	denom := float64(d.frames * 2)
	rms := math.Sqrt(d.power[0] / denom)
	bass, body := math.Sqrt(d.power[1]/denom), math.Sqrt(d.power[2]/denom)
	d.power, d.frames = [3]float64{}, 0
	d.elapsed += d.step
	onsetAt := d.elapsed - .5*d.step
	timeout := 1.65
	if d.view.BPM > 0 {
		timeout = math.Max(.9, 1.9*60/d.view.BPM)
	}
	// An isolated return after a gap must not inherit a locked pulse.
	if d.count > 0 && onsetAt-d.lastEvent > timeout {
		d.count = 0
		d.view = acquiringAudioPulse
	}

	// Low and body attacks admit both kick and snare. Thin treble ticks are
	// excluded; otherwise regular eighth-note hats dominate the pulse.
	kick := bass >= math.Max(.0055, d.bed[1]*1.32) &&
		bass-d.previous[1] >= math.Max(.0024, .20*d.previous[1]) && bass >= .24*rms
	snare := body >= math.Max(.009, d.bed[2]*1.40) &&
		body-d.previous[2] >= math.Max(.0040, .24*d.previous[2]) && body >= .48*rms
	rising := rms-d.previous[0] >= math.Max(.002, .10*d.previous[0])
	for i, v := range [3]float64{rms, bass, body} {
		d.bed[i] = approach(d.bed[i], v, d.step, .30)
		d.previous[i] = v
	}
	if !rising || audioDB(rms) < gateDB || (!kick && !snare) ||
		(d.count > 0 && onsetAt-d.lastEvent < .115) {
		return
	}

	d.lastEvent = onsetAt
	oldest := 0
	for oldest < d.count && onsetAt-d.events[oldest] > 8 {
		oldest++
	}
	if oldest == 0 && d.count == len(d.events) {
		oldest = 1
	}
	if oldest > 0 {
		d.count = copy(d.events[:], d.events[oldest:d.count])
	}
	d.events[d.count] = onsetAt
	d.count++
	next := estimateAudioPulse(d.events[:d.count])
	if next.State == "acquiring" {
		d.view = acquiringAudioPulse
	} else if next != *d.view {
		d.view = &next
	}
}

func estimateAudioPulse(events []float64) audioPulseView {
	out := audioPulseView{State: "acquiring"}
	if len(events) < 6 {
		return out
	}
	bestScore, bestPeriod := 0.0, 0.0
	// Adjacent or one-skip intervals are enough to propose pulse periods when
	// a single offbeat or a missed strike splits an otherwise regular pattern.
	// Only the last four attacks can anchor a fit, to shed old tempos.
	for end := 1; end < len(events); end++ {
		for skip := 1; skip <= 2 && skip <= end; skip++ {
			span := events[end] - events[end-skip]
			for pulses := 1; pulses <= 3; pulses++ {
				p := span / float64(pulses)
				if p < audioPulseMinPeriod-.01 || p > audioPulseMaxPeriod+.01 {
					continue
				}
				for a := len(events) - 4; a < len(events); a++ {
					candidate, score := fitAudioPulse(events, events[a], p)
					if score > bestScore {
						bestScore, bestPeriod = score, candidate
					}
				}
			}
		}
	}
	if bestScore >= .66 && bestPeriod >= audioPulseMinPeriod && bestPeriod <= audioPulseMaxPeriod {
		out.State = "tracking"
		out.BPM = math.Round(600/bestPeriod) / 10
		out.Confidence = math.Round(100*bestScore) / 100
	}
	return out
}

func fitAudioPulse(events []float64, anchor, period float64) (float64, float64) {
	tolerance := math.Max(.018, .08*period)
	matched, recent, syncopated := 0, 0, 0
	first, last := 0.0, math.Inf(-1)
	var errorSum, sumX, sumY, sumXY, sumXX float64
	for i, event := range events {
		diff := event - anchor
		k := math.Round(diff / period)
		err := math.Abs(diff - k*period)
		if err > tolerance {
			// A minority of strikes consistently falling between the beats
			// supports the grid without letting half-beats define its tempo.
			if math.Abs(err-.5*period) <= tolerance {
				syncopated++
			}
			continue
		}
		if k <= last {
			continue
		}
		if matched == 0 {
			first = k
		}
		last = k
		matched++
		if i >= len(events)-3 {
			recent++
		}
		errorSum += err / tolerance
		sumX += k
		sumY += diff
		sumXY += k * diff
		sumXX += k * k
	}
	if matched < 6 || recent < 2 {
		return 0, 0
	}
	n := float64(matched)
	agreement, coverage := n/float64(len(events)), n/(last-first+1)
	if agreement < .71 || coverage < .65 {
		return 0, 0
	}
	// Refine the grid slope from the quantized window positions rather than
	// returning the BPM of a single 10 ms-quantized interval.
	slope := (n*sumXY - sumX*sumY) / (n*sumXX - sumX*sumX)
	agreement += .55 * float64(syncopated) / float64(len(events))
	score := agreement * (.52 + .48*coverage) * (1 - .28*errorSum/n)
	return slope, score
}
