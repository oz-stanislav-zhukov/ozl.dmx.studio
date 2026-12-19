package dmxstudio

import "math"

// Peak envelope above a continuous bed of ordinary LED light.
const (
	spiderDriveGap = .14
	spiderDriveOn  = .05
	spiderDriveTau = .03
	// Graded peaks: strong beats full, in-between hits lower, build rising.
	spiderDrivePeakWeak  = .6
	spiderDrivePeakBuild = .45 // build roll starts here and rises to 1
)

type spiderDriveCue struct {
	active bool
	level  float64 // graded peak while a flash is on, then a very short tail
	floor  float64
	mask   uint8 // LEDs taking the flash; the others keep the bed
}

type spiderDriveState struct {
	section     string
	sectionBeat float64
	lastTick    int
	age         float64
	mask        uint8
	flip        bool
	peak        float64
	lastFire    float64 // beat of the last flash
}

func (s *spiderDriveState) cancel() { *s = spiderDriveState{age: math.Inf(1)} }

func (s *spiderDriveState) tick(dt, beats float64, on, onset, downbeat bool, section string) spiderDriveCue {
	if !on || section != "build" && section != "drop" || math.IsNaN(beats) || math.IsInf(beats, 0) {
		s.cancel()
		return spiderDriveCue{}
	}
	enter := s.section != section || beats < s.sectionBeat-.1
	if enter {
		s.cancel()
		s.section, s.sectionBeat, s.lastTick = section, beats, math.MinInt
		s.lastFire = beats
	}
	s.age += math.Max(0, math.Min(dt, 1/frameRate))
	// Drop: real kicks fire; the beat grid only fills in when no attack has
	// fired for 1.5 beats. Build: the deck grid roll (bars -> eighths).
	fire, full := onset, onset && (enter || downbeat)
	sub := 1.0
	if section == "build" {
		fire = false
		into := beats - s.sectionBeat
		if into >= 12 {
			sub = 2
		} else if into < 4 {
			sub = .25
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
	if section == "drop" && !enter && beats-s.lastFire < .52 && s.mask != 0 {
		fire = false
	}
	if fire && s.age >= spiderDriveGap {
		mask, peak := uint8(0xFF), 1.0
		if !full {
			s.flip = !s.flip
			mask = 0x55
			if s.flip {
				mask = 0xAA
			}
			switch positiveIndex(int((beats-s.sectionBeat)/4), 3) {
			case 1:
				mask = 0x0f
				if s.flip {
					mask = 0xf0
				}
			case 2:
				shift := uint(positiveIndex(int(math.Floor(beats))*2, 8))
				mask = uint8(7<<shift | 7>>(8-shift))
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
	if section == "drop" {
		// Two or three frames of hard light with a crisp cut to the low bed.
		if s.age < .095 {
			level = s.peak
		}
		return spiderDriveCue{active: true, level: level, mask: s.mask, floor: .035}
	}
	if s.age < spiderDriveOn {
		level = s.peak
	} else if !math.IsInf(s.age, 1) {
		level = s.peak * math.Exp(-(s.age-spiderDriveOn)/spiderDriveTau)
	}
	return spiderDriveCue{active: true, level: level, mask: s.mask, floor: .28}
}

// For LED i of the Spider bank: masked accents over a steady bed.
func (cue spiderDriveCue) led(i int) float64 {
	if cue.mask&(1<<uint(i%8)) != 0 {
		return cue.floor + (1-cue.floor)*cue.level
	}
	return cue.floor
}
