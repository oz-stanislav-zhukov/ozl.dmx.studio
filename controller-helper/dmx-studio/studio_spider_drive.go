package dmxstudio

import "math"

// Low nibble = first leg, high nibble = second. Bit zero is LED 1.
// Advance on attacks only. Finish short figures before choosing another.
var spiderFigures = [...][]uint8{
	{0xc3, 0x3c}, // 1100/0011, then 0011/1100
	{0x11, 0x22, 0x44, 0x88},
	{0x81, 0x42, 0x24, 0x18},
	{0x55, 0xaa},
	{0xa5, 0x5a},
	{0x99, 0x66},
	{0x0f, 0xf0},
	{0x33, 0x66, 0xcc},
	{0x01, 0x20, 0x04, 0x80},
	{0xff},
}

type spiderDriveCue struct {
	active, darkBEK bool
	level           float64
	mask            uint8
	brightness      [8]byte
	low             float64
}

type spiderDriveState struct {
	tune             tuning
	section          string
	age, peak, width float64
	mask             uint8
	brightness       [8]byte
	figure, step     int
	reverse, cut     bool
	remaining        int
}

func (s *spiderDriveState) cancel() { *s = spiderDriveState{tune: s.tune, age: math.Inf(1), figure: -1} }

func (s *spiderDriveState) accent(r liveResponse) {
	s.mask = r.mask
	if r.ready {
		if s.figure < 0 || s.step == len(spiderFigures[s.figure]) {
			next := int(r.event % uint64(len(spiderFigures)+1))
			if next == s.figure {
				next = (next + 1) % len(spiderFigures)
			}
			s.figure, s.step, s.reverse = next, 0, r.event&(1<<15) != 0
			if next == len(spiderFigures) {
				s.figure = -1
			} // free spectral mask
		}
		if s.figure >= 0 {
			row := spiderFigures[s.figure]
			i := s.step
			if s.reverse {
				i = len(row) - 1 - i
			}
			s.mask = row[i]
			s.step++
		}
	}
	s.brightness = [8]byte{}
	lead := -1
	low := s.tune.at("spider.drive.low")
	for i, v := range r.leds {
		if s.mask&(1<<i) == 0 {
			continue
		}
		if lead < 0 || v > r.leds[lead] {
			lead = i
		}
		weight := float64(byte(r.event>>(8*i))) / 255
		s.brightness[i] = byte(math.Max(1, low+math.Round((255-low)*unit(.72*weight+.28*v))))
	}
	if lead >= 0 {
		s.brightness[lead] = 255
	}
	short, long := s.tune.span("spider.drive.min", "spider.drive.max")
	s.width = (short + (long-short)*float64(byte(r.event>>24))/255) / 1000
	if s.section == "drop" && r.ready {
		if s.remaining == 0 {
			s.cut = !s.cut
			s.remaining = 2 + int((r.event>>41)%4)
		}
		s.remaining--
	}
}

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
	if r.attack && s.age >= s.tune.at("spider.drive.gap")/1000 {
		s.age, s.peak = 0, 1
		s.accent(r)
		if section == "build" {
			s.peak = .45 + .55*unit(r.flux*6+r.air)
		}
	}
	cue := spiderDriveCue{active: true, mask: s.mask, brightness: s.brightness, low: s.tune.at("spider.drive.low")}
	if section == "drop" {
		if s.age < s.width {
			cue.level = s.peak
		}
		cue.darkBEK = s.cut && cue.level == 0
	} else {
		cue.level = s.peak * math.Exp(-s.age*1000/s.tune.at("spider.drive.fade"))
	}
	return cue
}

func (cue spiderDriveCue) led(i int) float64 {
	v := cue.brightness[i]
	if v == 0 || cue.level < .035 {
		return 0
	}
	return math.Round(cue.low+(float64(v)-cue.low)*cue.level) / 255
}
