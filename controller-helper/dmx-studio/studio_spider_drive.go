package dmxstudio

import "math"

// Spider LED drive: an owner-requested beat strobe made only of the eight
// ordinary LED dimmers (A005..A012). It never writes the shutter/strobe
// channel, lasers or macros. It runs only under the same gate as the LED
// punch (live output, real playing deck, fresh audio, Energetic style and
// the explicit showLEDStrobe opt-in) and only in build/drop (driveSection:
// live audio director corrected by Engine's saved track overview). Soft
// parts keep the smooth score.
//
//	drop:  every real kick flashes; downbeat kicks light all eight LEDs,
//	       others alternate odd/even halves; the beat grid only fills in
//	       after 1.5 beats without a kick.
//	build: the deck's beat grid drives an accelerating roll:
//	       quarter notes, then eighths after 8 beats, sixteenths after 12.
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
	lastFire            float64 // beat of the last flash
}

func (s *spiderDriveState) cancel() { *s = spiderDriveState{age: math.Inf(1)} }

func (s *spiderDriveState) tick(dt, beats float64, on, onset, downbeat bool, section string) spiderDriveCue {
	if !on || section != "build" && section != "drop" || math.IsNaN(beats) || math.IsInf(beats, 0) {
		s.cancel()
		return spiderDriveCue{}
	}
	if s.section != section {
		s.section, s.sectionBeat, s.lastTick = section, beats, math.MinInt
		s.lastFire = beats
	}
	s.age += math.Max(0, math.Min(dt, 1/frameRate))
	// Drop: real kicks fire; the beat grid only fills in when no attack has
	// fired for 1.5 beats. Build: the deck grid roll (quarters -> sixteenths).
	fire, full := onset, onset && downbeat
	sub := 1.0
	if section == "build" {
		into := beats - s.sectionBeat
		if into >= 12 {
			sub = 4
		} else if into >= 8 {
			sub = 2
		}
	}
	n := int(math.Floor(beats * sub))
	if s.lastTick == math.MinInt {
		s.lastTick = n // start on the next grid line, not mid-beat
	}
	if n != s.lastTick {
		s.lastTick = n
		if section == "build" || beats-s.lastFire >= 1.5 {
			fire = true
		}
	}
	if fire && s.age >= spiderDriveGap {
		mask, peak := uint8(0xFF), 1.0
		if !full {
			s.flip = !s.flip
			mask = 0x55
			if s.flip {
				mask = 0xAA
			}
			if !onset {
				peak = spiderDrivePeakWeak // grid fill-in, no real kick
			}
		}
		if section == "build" {
			// The roll grows brighter toward the drop over 16 beats.
			peak = spiderDrivePeakBuild + (1-spiderDrivePeakBuild)*math.Min(1, (beats-s.sectionBeat)/16)
		}
		s.age, s.mask, s.peak, s.lastFire = 0, mask, peak, beats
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
