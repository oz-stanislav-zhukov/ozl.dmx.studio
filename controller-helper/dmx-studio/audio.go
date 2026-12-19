package dmxstudio

// Local addition 2026-12-17: bounded audio-energy analysis. Audio is never sent
// to a browser, written to disk, or used to drive smoke/strobe/reset channels.
import (
	"math"
	"strings"
	"sync"
	"time"

	"github.com/Cd1s/EngineX-OS/docs/mods/src/audiotap"
)

type audioSettings struct {
	Mode                      string
	Gain, GateDB, Sensitivity float64
	Bands                     audioBands
}
// Borders in Hz between the bass, middle and high meters.
type audioBands struct{ BassFrom, BassTo, MidTo float64 }

type audioSnapshot struct {
	Enabled    bool      `json:"enabled"`
	Available  bool      `json:"available"`
	State      string    `json:"state"`
	Error      string    `json:"error"`
	Source     string    `json:"source"`
	SampleRate uint32    `json:"sampleRate"`
	Level      float64   `json:"level"`
	Bass       float64   `json:"bass"`
	Mid        float64   `json:"mid"`
	High       float64   `json:"high"`
	Hit        float64   `json:"hit"`
	DBFS       float64   `json:"dbFS"`
	AgeMS      int64     `json:"ageMs"`
	Response   float64   `json:"response"`
	Spectrum   []float64 `json:"spectrum,omitempty"`
	SpectrumHz []float64 `json:"spectrumHz,omitempty"`

	Pulse *audioPulseView `json:"pulse,omitempty"`
}
type audioEngine struct {
	mu         sync.Mutex
	settings   audioSettings
	generation uint64
	value      audioSnapshot
	at         time.Time
}

func newAudioEngine() *audioEngine {
	return &audioEngine{value: audioSnapshot{State: "off", Source: "Engine master tap", DBFS: -120, AgeMS: -1}}
}
func (a *audioEngine) configure(c map[string]any) {
	s := audioSettings{Mode: c["musicMode"].(string), Gain: c["audioGain"].(float64), GateDB: c["audioGateDB"].(float64), Sensitivity: c["audioSensitivity"].(float64)}
	a.mu.Lock()
	defer a.mu.Unlock()
	// New borders apply to the running analysis; only the rest restarts it.
	t := tuningOf(c)
	s.Bands.BassFrom, s.Bands.BassTo = t.span("mode.band.bassFrom", "mode.band.bassTo")
	s.Bands.MidTo = math.Max(s.Bands.BassTo, t.at("mode.band.midTo"))
	a.settings.Bands = s.Bands
	if s == a.settings {
		return
	}
	a.settings = s
	a.generation++
	enabled := s.Mode == "audio" || s.Mode == "hybrid"
	state := "off"
	if enabled {
		state = "connecting"
	}
	a.value = audioSnapshot{Enabled: enabled, State: state, Source: "Engine master tap", DBFS: -120, AgeMS: -1}
	a.at = time.Time{}
}
func (a *audioEngine) publish(s audioSnapshot, at time.Time, generation uint64) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if generation != a.generation {
		return
	}
	a.value = s
	a.at = at
}
func (a *audioEngine) snapshot() audioSnapshot {
	a.mu.Lock()
	defer a.mu.Unlock()
	s := a.value
	if !a.at.IsZero() {
		s.AgeMS = time.Since(a.at).Milliseconds()
	}
	if s.Available && (s.AgeMS < 0 || s.AgeMS > 300) {
		s.Available = false
		s.State = "stale"
		s.Error = "No fresh audio samples"
		s.Level = 0
		s.Bass = 0
		s.Mid = 0
		s.High = 0
		s.Hit = 0
		s.Response = 0
		s.DBFS = -120
		s.Spectrum = nil
		s.Pulse = nil
	}
	return s
}

type audioDSP struct {
	spectrum                                                spectrumDSP
	low30, low180, low2200                                  [2]float64
	meanBass, level, bass, mid, high, hit, lastHit, elapsed float64

	pulse      audioPulseDSP
	sampleRate uint32
}

func unit(v float64) float64    { return math.Max(0, math.Min(1, v)) }
func audioDB(v float64) float64 { return math.Max(-120, 20*math.Log10(math.Max(v, 1e-6))) }
func smoothAudio(old, target, dt float64) float64 {
	tau := .16
	if target > old {
		tau = .025
	}
	return target + (old-target)*math.Exp(-dt/tau)
}
func (d *audioDSP) process(samples []float32, frames int, rate uint32, settings audioSettings) audioSnapshot {
	s := audioSnapshot{Enabled: true, Available: true, State: "listening", Source: "Engine master tap", SampleRate: rate, DBFS: -120}
	if frames <= 0 || len(samples) < frames*4 || rate < 8000 || rate > 192000 {
		s.Available = false
		s.State = "unavailable"
		return s
	}
	if d.sampleRate != rate {
		*d = audioDSP{sampleRate: rate, pulse: newAudioPulseDSP(rate)}
	}
	dt := float64(frames) / float64(rate)
	d.elapsed += dt
	bands := settings.Bands
	if bands == (audioBands{}) {
		bands = audioBands{30, 180, 2200}
	}
	a30 := 1 - math.Exp(-2*math.Pi*bands.BassFrom/float64(rate))
	a180 := 1 - math.Exp(-2*math.Pi*bands.BassTo/float64(rate))
	a2200 := 1 - math.Exp(-2*math.Pi*bands.MidTo/float64(rate))
	var total, low, mid, high float64
	for f := 0; f < frames; f++ {
		var stereo [2]float64
		var framePower, frameLow, frameMid float64
		for ch := 0; ch < 2; ch++ {
			v := float64(samples[f*4+ch])
			if math.IsNaN(v) || math.IsInf(v, 0) {
				v = 0
			}
			v = math.Max(-1, math.Min(1, v))
			stereo[ch] = v
			d.low30[ch] += a30 * (v - d.low30[ch])
			d.low180[ch] += a180 * (v - d.low180[ch])
			d.low2200[ch] += a2200 * (v - d.low2200[ch])
			b := d.low180[ch] - d.low30[ch]
			m := d.low2200[ch] - d.low180[ch]
			h := v - d.low2200[ch]
			power, bassPower, midPower := v*v, b*b, m*m
			total += power
			low += bassPower
			mid += midPower
			high += h * h
			framePower += power
			frameLow += bassPower
			frameMid += midPower
		}
		d.pulse.push(framePower, frameLow, frameMid, settings.GateDB)
		d.spectrum.push(stereo[0], stereo[1])
	}
	denom := float64(frames * 2)
	rms := math.Sqrt(total / denom)
	bassRMS := math.Sqrt(low/denom) * settings.Gain
	s.DBFS = audioDB(rms)
	audible := s.DBFS >= settings.GateDB
	levelTarget := 0.0
	if audible {
		levelTarget = unit((audioDB(rms*settings.Gain) + 72) / 72)
	}
	d.level = smoothAudio(d.level, levelTarget, dt)
	d.bass = smoothAudio(d.bass, unit((audioDB(bassRMS)+72)/72), dt)
	d.mid = smoothAudio(d.mid, unit((audioDB(math.Sqrt(mid/denom)*settings.Gain)+72)/72), dt)
	d.high = smoothAudio(d.high, unit((audioDB(math.Sqrt(high/denom)*settings.Gain)+72)/72), dt)
	d.hit *= math.Exp(-dt / .18)
	threshold := math.Max(1.15, 1.7/settings.Sensitivity)
	if audible && bassRMS > math.Max(.002, d.meanBass*threshold) && bassRMS-d.meanBass > .002/settings.Sensitivity && (d.lastHit == 0 || d.elapsed-d.lastHit >= .18) {
		d.hit = 1
		d.lastHit = d.elapsed
	}
	d.meanBass += (bassRMS - d.meanBass) * (1 - math.Exp(-dt/.4))
	if !audible {
		s.State = "silent"
		d.bass = smoothAudio(d.bass, 0, dt)
		d.mid = smoothAudio(d.mid, 0, dt)
		d.high = smoothAudio(d.high, 0, dt)
	}
	s.Level = unit(d.level)
	s.Bass = unit(d.bass)
	s.Mid = unit(d.mid)
	s.High = unit(d.high)
	s.Hit = unit(d.hit)
	s.Response = unit(s.Level * (.25 + .75*s.Hit))
	if s.Level < .001 {
		s.Level = 0
		s.Response = 0
	}
	if audible {
		s.Pulse = d.pulse.view
	}
	s.Spectrum, s.SpectrumHz = d.spectrum.analyze(rate, dt, settings.Gain, audible)
	return s
}

func (f *Feature) audioLoop() {
	defer close(f.audioDone)
	var reader *audiotap.Tap4Reader
	defer func() {
		if reader != nil {
			reader.Close()
		}
	}()
	var dsp audioDSP
	var lastAttempt, lastRead time.Time
	var generation uint64
	buffer := make([]float32, 4096*4)
	tick := time.NewTicker(10 * time.Millisecond)
	defer tick.Stop()
	for {
		select {
		case <-f.stop:
			return
		case <-tick.C:
		}
		f.audio.mu.Lock()
		settings, current := f.audio.settings, f.audio.generation
		f.audio.mu.Unlock()
		enabled := settings.Mode == "audio" || settings.Mode == "hybrid"
		if current != generation {
			dsp = audioDSP{}
			generation = current
			lastAttempt = time.Time{}
			if reader != nil {
				reader.Close()
				reader = nil
			}
		}
		if !enabled {
			if reader != nil {
				reader.Close()
				reader = nil
			}
			continue
		}
		failure := func(state, msg string) {
			f.audio.publish(audioSnapshot{Enabled: true, State: state, Error: msg, Source: "Engine master tap", DBFS: -120, AgeMS: -1}, time.Time{}, generation)
		}
		if reader == nil {
			if time.Since(lastAttempt) < time.Second {
				continue
			}
			lastAttempt = time.Now()
			var err error
			reader, err = audiotap.OpenTap4("")
			if err == nil {
				status := reader.Status()
				if !status.WriterAlive {
					err = fmtAudioError("Engine audio writer is offline")
				} else {
					err = reader.TryArm()
				}
			}
			if err != nil {
				if reader != nil {
					reader.Close()
					reader = nil
				}
				state := "unavailable"
				if strings.Contains(err.Error(), "busy") || strings.Contains(err.Error(), "active reader") {
					state = "busy"
				}
				failure(state, err.Error())
				continue
			}
			// A newly armed writer has no continuity with a previous reader.
			dsp = audioDSP{}
			lastRead = time.Now()
		}
		status := reader.Status()
		if !status.WriterAlive || !reader.WriterUnchanged() || status.SampleRate < 8000 || status.SampleRate > 192000 || status.ActiveChans < 2 {
			reader.Close()
			reader = nil
			failure("unavailable", "Engine master audio format/writer changed")
			continue
		}
		reader.Heartbeat()
		n := reader.ReadAvailable(buffer, 4096)
		readStatus := reader.Status()
		if !readStatus.WriterAlive || !reader.WriterUnchanged() || readStatus.SampleRate != status.SampleRate || readStatus.ActiveChans < 2 {
			reader.Close()
			reader = nil
			failure("unavailable", "Engine master audio format/writer changed")
			continue
		}
		if readStatus.Overruns != status.Overruns {
			// A gap cannot carry smoothing, catch-up pulses or confidence past it.
			dsp = audioDSP{}
			lastRead = time.Now()
			failure("stale", "Engine master audio ring skipped samples")
			continue
		}
		if n > 0 {
			f.audio.publish(dsp.process(buffer, n, status.SampleRate, settings), time.Now(), generation)
			lastRead = time.Now()
		} else if time.Since(lastRead) > 350*time.Millisecond {
			reader.Close()
			reader = nil
			failure("stale", "Engine audio samples stopped")
		}
	}
}

type fmtAudioError string

func (e fmtAudioError) Error() string { return string(e) }

func (f *Feature) musicFactor(beats float64) float64 {
	mode, _ := studioAutoValue(f.Config, "musicMode").(string)
	if mode == "" || mode == "off" {
		return 1
	}
	phase := beats - math.Floor(beats)
	pulse := .15 + .85*math.Exp(-phase/.18)
	if mode == "beat" {
		if f.clock.deck != 0 && !f.clock.playing {
			return 0
		}
		return pulse
	}
	s := f.audio.snapshot()
	if !s.Available {
		return 0
	}
	if mode == "hybrid" {
		return unit(s.Level * math.Max(.25+.75*s.Hit, pulse))
	}
	return s.Response
}
