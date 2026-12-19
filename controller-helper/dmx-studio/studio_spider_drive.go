package dmxstudio

import "math"

// Peak envelope above a continuous bed of ordinary LED light.
const spiderDriveGap = .14

type spiderDriveCue struct {
	active bool
	level  float64 // graded peak while a flash is on, then a very short tail
	floor  float64
	mask   uint8 // LEDs taking the flash; the others keep the bed
}

type spiderDriveState struct {
	section   string
	age, peak float64
	mask      uint8
}

func (s *spiderDriveState) cancel() { *s = spiderDriveState{age: math.Inf(1)} }

// No metronome fill. A missing kick is a real gap in the music.
func (s *spiderDriveState) tick(dt float64, on bool, section string, r liveResponse) spiderDriveCue {
	if !on || section != "build" && section != "drop" {
		s.cancel()
		return spiderDriveCue{}
	}
	if section != s.section {
		s.cancel()
		s.section = section
	}
	s.age += math.Max(0, math.Min(dt, .1))
	if r.attack && s.age >= spiderDriveGap {
		s.age, s.mask, s.peak = 0, r.mask, 1
		if section == "build" {
			s.peak = .45 + .55*unit(r.flux*6+r.air)
		}
	}
	if section == "drop" {
		level := 0.
		if s.age < .095 {
			level = s.peak
		}
		return spiderDriveCue{active: true, level: level, mask: s.mask, floor: .035}
	}
	return spiderDriveCue{active: true, level: s.peak * math.Exp(-s.age/.085), mask: s.mask, floor: .28}
}

// For LED i of the Spider bank: masked accents over a steady bed.
func (cue spiderDriveCue) led(i int) float64 {
	if cue.mask&(1<<uint(i%8)) != 0 {
		return cue.floor + (1-cue.floor)*cue.level
	}
	return cue.floor
}
