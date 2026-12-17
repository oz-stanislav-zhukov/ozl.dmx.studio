package dmxstudio

import (
	"math"
	"math/cmplx"
)

const fftSize = 1024
const spectrumBands = 16

type spectrumDSP struct {
	samples     [2][fftSize]float64
	next, count int
	elapsed     float64
	levels      [spectrumBands]float64
}

func fft(a *[fftSize]complex128) {
	for i, j := 1, 0; i < fftSize; i++ {
		bit := fftSize >> 1
		for j&bit != 0 {
			j ^= bit
			bit >>= 1
		}
		j ^= bit
		if i < j {
			a[i], a[j] = a[j], a[i]
		}
	}
	for size := 2; size <= fftSize; size *= 2 {
		step := cmplx.Rect(1, -2*math.Pi/float64(size))
		for start := 0; start < fftSize; start += size {
			w := complex(1, 0)
			for j := 0; j < size/2; j++ {
				u, v := a[start+j], w*a[start+j+size/2]
				a[start+j], a[start+j+size/2] = u+v, u-v
				w *= step
			}
		}
	}
}

func (d *spectrumDSP) push(left, right float64) {
	d.samples[0][d.next], d.samples[1][d.next] = left, right
	d.next = (d.next + 1) % fftSize
	if d.count < fftSize {
		d.count++
	}
}

// Separate stereo FFTs preserve energy even for opposite-phase stereo material.
// Only 16 normalized band energies leave the helper, never raw audio samples.
func (d *spectrumDSP) analyze(rate uint32, dt, gain float64, audible bool) ([]float64, []float64) {
	d.elapsed += dt
	centers := make([]float64, spectrumBands)
	for i := range centers {
		centers[i] = 63 * math.Pow(16000.0/63, float64(i)/(spectrumBands-1))
	}
	if d.elapsed >= .08 && d.count == fftSize {
		var power [fftSize / 2]float64
		if audible {
			for channel := 0; channel < 2; channel++ {
				var bins [fftSize]complex128
				for i := range bins {
					window := .5 - .5*math.Cos(2*math.Pi*float64(i)/(fftSize-1))
					bins[i] = complex(d.samples[channel][(d.next+i)%fftSize]*window, 0)
				}
				fft(&bins)
				for i := 1; i < len(power); i++ {
					m := cmplx.Abs(bins[i]) * 4 / fftSize
					power[i] += m * m / 2
				}
			}
		}
		ratio := math.Sqrt(math.Pow(16000.0/63, 1.0/(spectrumBands-1)))
		for band, hz := range centers {
			low := max(1, int(math.Floor(hz/ratio*fftSize/float64(rate))))
			high := min(len(power)-1, max(low, int(math.Ceil(hz*ratio*fftSize/float64(rate)))))
			peak := 0.0
			for i := low; i <= high; i++ {
				peak = math.Max(peak, power[i])
			}
			target := 0.0
			if audible {
				target = unit((audioDB(math.Sqrt(peak)*gain) + 72) / 72)
			}
			d.levels[band] = smoothAudio(d.levels[band], target, d.elapsed)
		}
		d.elapsed = 0
	}
	return append([]float64{}, d.levels[:]...), centers
}
