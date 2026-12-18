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
	// Owner 2026-12-19 ("техно", "как у эпилептика"): hard on/off, no fade.
	// A hit holds the LEDs at full for spiderDriveOn, then they are dark.
	spiderDriveGap = .066 // s, two frames: at most ~15 flashes per second
	spiderDriveOn  = .05  // s, at 30 fps this is one or two full frames
	spiderDriveTau = .03  // s, very short tail after the flash, not a fade
	// Graded peaks: strong beats full, in-between hits lower, build rising.
	spiderDrivePeakWeak  = .6
	spiderDrivePeakBuild = .45 // build roll starts here and rises to 1
)

type spiderDriveCue struct {
	active bool
	level  float64 // graded peak while a flash is on, then a very short tail
	floor  float64
	mask   uint8 // LEDs taking the flash; the others stay dark
}

type spiderDriveState struct {
	section             string
	sectionBeat, tickAt float64
	lastTick            int
	age                 float64
	mask                uint8
	flip                bool
	peak                float64
}

func (s *spiderDriveState) cancel() { *s = spiderDriveState{age: math.Inf(1)} }

// Grid: groove every beat, drop every eighth, build quarter -> eighth after
// 8 beats -> sixteenth after 12. Real attacks fire too. Downbeats light all
// eight LEDs (in a drop, every beat does), other flashes swap odd/even halves.
func (s *spiderDriveState) tick(dt, beats float64, on, onset, downbeat bool, section string) spiderDriveCue {
	if !on || section != "groove" && section != "build" && section != "drop" || math.IsNaN(beats) || math.IsInf(beats, 0) {
		s.cancel()
		return spiderDriveCue{}
	}
	if s.section != section {
		s.section, s.sectionBeat, s.lastTick = section, beats, math.MinInt
	}
	s.age += math.Max(0, math.Min(dt, 1/frameRate))
	sub := 1.0
	switch section {
	case "drop":
		sub = 2
	case "build":
		into := beats - s.sectionBeat
		if into >= 12 {
			sub = 4
		} else if into >= 8 {
			sub = 2
		}
	}
	fire := onset
	n := int(math.Floor(beats * sub))
	if s.lastTick == math.MinInt {
		s.lastTick = n // start on the next grid line, not mid-beat
	}
	full := onset && downbeat
	if n != s.lastTick {
		s.lastTick, fire = n, true
		// Drop: every beat hits with all the light, eighths in between swap.
		full = full || section == "drop" && n%2 == 0
	}
	if fire && s.age >= spiderDriveGap {
		mask, peak := uint8(0xFF), 1.0
		if !full {
			peak = spiderDrivePeakWeak
			s.flip = !s.flip
			mask = 0x55
			if s.flip {
				mask = 0xAA
			}
		}
		if section == "build" {
			// The roll grows brighter toward the drop over 16 beats.
			peak = spiderDrivePeakBuild + (1-spiderDrivePeakBuild)*math.Min(1, (beats-s.sectionBeat)/16)
		}
		s.age, s.mask, s.peak = 0, mask, peak
	}
	level := 0.0
	if s.age < spiderDriveOn {
		level = s.peak
	} else if !math.IsInf(s.age, 1) {
		level = s.peak * math.Exp(-(s.age-spiderDriveOn)/spiderDriveTau)
	}
	return spiderDriveCue{active: true, level: level, mask: s.mask}
}

// For LED i of the Spider bank: full while flashing and in the mask, else dark.
func (cue spiderDriveCue) led(i int) float64 {
	if cue.mask&(1<<uint(i%8)) != 0 {
		return cue.level
	}
	return cue.floor
}
