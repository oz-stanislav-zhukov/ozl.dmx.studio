package dmxstudio

import "math"

// Spider LED drive: an owner-requested beat strobe made only of the eight
// ordinary LED dimmers (A005..A012). It never writes the shutter/strobe
// channel, lasers or macros. It runs only under the same gate as the LED
// punch (live output, real playing deck, fresh audio, Energetic style and
// the explicit showLEDStrobe opt-in) and only in groove/build/drop.
//
//	groove: a softer hit of all eight LEDs on each bar's downbeat attack.
//	drop:  every corroborated attack flashes. Downbeats light all eight
//	       LEDs, other attacks alternate odd/even halves.
//	build: the deck's beat grid drives an accelerating roll:
//	       quarter notes, then eighths after 8 beats, sixteenths after 12.
//
// level = 255 * pattern * (floor + (1-floor) * exp(-age/tau))
const (
	spiderDriveGap      = .10 // s, never faster than 10 flashes per second
	spiderDriveDropTau  = .07
	spiderDriveBuildTau = .09
	spiderDriveDropLow  = .12
	spiderDriveBuildLow = .30
	// groove: a softer full-Spider hit on each bar's downbeat attack only.
	spiderDriveGrooveTau = .12
	spiderDriveGrooveLow = .45
)

type spiderDriveCue struct {
	active bool
	level  float64 // floor + flash envelope, 0..1
	floor  float64
	mask   uint8 // LEDs taking the flash; the others stay at the floor
}

type spiderDriveState struct {
	section             string
	sectionBeat, tickAt float64
	lastTick            int
	age                 float64
	mask                uint8
	flip                bool
}

func (s *spiderDriveState) cancel() { *s = spiderDriveState{age: math.Inf(1)} }

func (s *spiderDriveState) tick(dt, beats float64, on, onset, downbeat bool, section string) spiderDriveCue {
	if !on || section != "groove" && section != "build" && section != "drop" || math.IsNaN(beats) || math.IsInf(beats, 0) {
		s.cancel()
		return spiderDriveCue{}
	}
	if s.section != section {
		s.section, s.sectionBeat, s.lastTick = section, beats, math.MinInt
	}
	s.age += math.Max(0, math.Min(dt, 1/frameRate))
	fire, mask := false, uint8(0xFF)
	switch section {
	case "groove":
		fire = onset && downbeat
	case "drop":
		if onset {
			fire = true
			if !downbeat {
				s.flip = !s.flip
				mask = 0x55
				if s.flip {
					mask = 0xAA
				}
			}
		}
	case "build":
		into := beats - s.sectionBeat
		sub := 1.0
		if into >= 12 {
			sub = 4
		} else if into >= 8 {
			sub = 2
		}
		n := int(math.Floor(beats * sub))
		if s.lastTick == math.MinInt {
			s.lastTick = n // start on the next grid line, not mid-beat
		}
		if n != s.lastTick {
			s.lastTick, fire = n, true
		}
	}
	if fire && s.age >= spiderDriveGap {
		s.age, s.mask = 0, mask
	}
	tau, low := spiderDriveDropTau, spiderDriveDropLow
	switch section {
	case "build":
		tau, low = spiderDriveBuildTau, spiderDriveBuildLow
	case "groove":
		tau, low = spiderDriveGrooveTau, spiderDriveGrooveLow
	}
	env := 0.0
	if !math.IsInf(s.age, 1) {
		env = math.Exp(-s.age / tau)
	}
	return spiderDriveCue{active: true, level: low + (1-low)*env, floor: low, mask: s.mask}
}

// For LED i of the Spider bank: the drive level or the floor.
func (cue spiderDriveCue) led(i int) float64 {
	if cue.mask&(1<<uint(i%8)) != 0 {
		return cue.level
	}
	return cue.floor
}
