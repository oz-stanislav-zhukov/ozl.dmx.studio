package dmxstudio

import "math"

// This voice only lifts ordinary dimmers. It is deliberately not the show
// director's hardware-effect gate, and never supplies shutter or laser values.
const (
	ledPunchAttack   = 1 / frameRate
	ledPunchHold     = 1 / frameRate
	ledPunchFall     = 3 / frameRate
	ledPunchLength   = ledPunchAttack + ledPunchHold + ledPunchFall
	ledPunchGap      = 1.2 // across all fixture banks
	ledPunchBeats    = 2.0
	ledPunchWarm     = .65
	ledPunchClockAge = .80 // seconds of monotonic clock age
	ledPunchFrame    = .20 // seconds since the last sent frame
)

type studioLEDPunchCue struct {
	bank, pair int
	amount     float64
}

type studioLEDPunchClock struct {
	deck       int
	origin, id string
}

type studioLEDPunchState struct {
	clock                              studioLEDPunchClock
	banks                              uint8
	awake, active                      bool
	cursor, pair, hits                 int
	bank, pulsePair                    int
	start, nextAt, nextBeat, now, beat float64
	section, lastAccentSection         string
}

func studioLEDPunchBank(family, bank int) int {
	// Order the two fixture families between siblings: Spider 1, BEK 1,
	// Spider 2, BEK 2. Skipping absent banks does not invent fixtures.
	return family - scoreSpider + 2*bank
}

func studioLEDPunchBanks(patch []map[string]any, groups map[[2]int]int) uint8 {
	var mask uint8
	for _, fixture := range patch {
		family := scoreFamily(pyStr(fixture["profile"]))
		if family == scoreSpider || family == scoreHead {
			mask |= 1 << studioLEDPunchBank(family, groups[showKey(fixture)])
		}
	}
	return mask
}

func (p *studioLEDPunchState) cancel() {
	p.awake, p.active = false, false
	p.hits = 0
	p.section, p.lastAccentSection = "", ""
	// Keep the absolute wall-time refractory limit, even through a loss of
	// signal or a switch of patch. Canceling must not re-arm a second flash.
}

func (p *studioLEDPunchState) chooseBank() int {
	for offset := 0; offset < 4; offset++ {
		bank := (p.cursor + offset) % 4
		if p.banks&(1<<bank) != 0 {
			p.cursor = (bank + 1) % 4
			return bank
		}
	}
	return -1
}

func (p *studioLEDPunchState) tick(now, beats float64, clock studioLEDPunchClock, enabled, onset, downbeat bool, section string) studioLEDPunchCue {
	if !enabled || p.banks == 0 || math.IsNaN(now) || math.IsInf(now, 0) || now < 0 ||
		math.IsNaN(beats) || math.IsInf(beats, 0) || section != "groove" && section != "build" && section != "drop" {
		p.cancel()
		return studioLEDPunchCue{}
	}
	if p.now > now {
		p.cancel()
		p.nextAt = now + ledPunchGap
	}
	if !p.awake || p.clock != clock || beats < p.beat-.01 || beats-p.beat > 1 {
		p.cancel()
		p.awake, p.clock = true, clock
		p.nextAt = math.Max(p.nextAt, now+ledPunchWarm)
		p.nextBeat = beats + ledPunchBeats
	}
	p.now, p.beat = now, beats
	if p.section != section {
		p.section, p.hits = section, 0
	}
	if onset {
		p.hits = min(6, p.hits+1)
		selected := downbeat && p.hits >= 3 || p.hits >= 6
		switch section {
		case "build":
			selected = downbeat && p.hits >= 2 || p.hits >= 4
		case "drop":
			selected = p.lastAccentSection != "drop" || downbeat || p.hits >= 3
		}
		if selected && now+1e-9 >= p.nextAt && beats+1e-9 >= p.nextBeat {
			p.bank = p.chooseBank()
			p.pulsePair = p.pair
			if p.bank%2 == 0 {
				p.pair = (p.pair + 1) % 4
			}
			p.active, p.start, p.hits = true, now, 0
			p.lastAccentSection = section
			p.nextAt, p.nextBeat = now+ledPunchGap, beats+ledPunchBeats
		}
	}
	age := now - p.start
	if !p.active || age < 0 || age >= ledPunchLength {
		p.active = false
		return studioLEDPunchCue{}
	}
	amount := 1.0
	if age < ledPunchAttack {
		amount = smooth01(age / ledPunchAttack)
	} else if age > ledPunchAttack+ledPunchHold {
		amount = 1 - smooth01((age-ledPunchAttack-ledPunchHold)/ledPunchFall)
	}
	return studioLEDPunchCue{bank: p.bank, pair: p.pulsePair, amount: amount}
}

// driveSection: where the hard Spider strobe and wide moves belong. The
// owner wants them in drops and builds only; soft parts keep the smooth
// score. Engine's saved overview of the track (deck_overview_hint.go)
// corrects the live audio director: a loud part of this track counts as a
// drop, a soft part never strobes.
func (fr *showFrame) driveSection() string {
	section := fr.cue.section
	switch {
	case fr.trackRank >= 0 && fr.trackRank < overviewSoft:
		return "soft"
	case section == "groove" && fr.trackRank >= overviewLoud:
		return "drop"
	case section == "build" || section == "drop":
		return section
	}
	return "soft"
}

func (f *Feature) studioLEDPunchFrame(fr *showFrame, c map[string]any, totalBeats, now float64) studioLEDPunchCue {
	k := f.clock
	clock := studioLEDPunchClock{k.deck, k.sourceOrigin, k.sourceID}
	realDeck := k.deck > 0 && k.deck <= 4 && k.playing && k.sourceID != "" &&
		(k.sourceOrigin == "local" || k.sourceOrigin == "peer" || k.sourceOrigin == "prolink") &&
		k.bpm >= 50 && k.bpm <= 240 && now >= k.updated && now-k.updated <= ledPunchClockAge
	// A start, blackout, or stale sender never replays a prior pulse. The
	// clock is not a trigger either: only the score's corroborated onset is.
	confirmedOutput := f.lastOutputAt >= 0 && now >= f.lastOutputAt && now-f.lastOutputAt <= ledPunchFrame &&
		f.lastOutputSignature == f.perf.signature
	drive := f.Running && confirmedOutput && realDeck && fr.music && fr.fresh && fr.energy >= .16 &&
		fr.style == "energetic" && c["showLEDStrobe"] == true && num(c["showAccent"]) > 0
	on := drive && studioOwnsLights(c)
	// The Spider drive runs in the manual music program too (same opt-in).
	fr.spiderDrive = f.perf.spiderDrive.tick(fr.dt, totalBeats, drive, fr.cue.onset, fr.cue.downbeat, fr.driveSection())
	return f.perf.ledPunch.tick(now, totalBeats, clock, on, fr.cue.studioOnset, fr.cue.studioDownbeat, fr.cue.section)
}

func (cue studioLEDPunchCue) forBank(family, bank int) float64 {
	if family != scoreSpider && family != scoreHead || cue.bank != studioLEDPunchBank(family, bank) {
		return 0
	}
	return cue.amount
}

func studioLEDPunchLift(value, strength, pulse float64) float64 {
	// Add headroom only. Never chop the base look, replace the palette, or
	// exceed the normal applied dimmer and channel ceilings.
	const peak = .96
	return value + math.Max(0, peak-value)*math.Sqrt(strength)*pulse
}
