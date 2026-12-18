package dmxstudio

import "math"

const (
	toneBlue = iota
	toneBass
	toneBright
	toneRise
	toneDrop
)

type scoreCue struct {
	section, trigger            string
	advance, pulse, gold        float64
	flash, colorMix, shapeMix   float64
	tone, previousTone          int
	reply, previousReply        int
	scene, previousScene        int
	step, previousStep          int
	stepMix                     float64
	studioBase, studioPulse     float64
	studioOnset, studioDownbeat bool
	// Same corroborated attack / downbeat in every music mode (manual too):
	// fixed motor poses and the LED drive answer them, not only Studio.
	onset, downbeat bool
	studioHue                   studioHueCue
}

type musicalScore struct {
	initialized, live, rest, hitHigh                              bool
	lastBeat, bassBed, lastBass, lastHigh                         float64
	quietBeats, sinceCue, sinceShape, onsetAge, goldAge, flashAge float64
	energyMark, bassMark, highMark                                float64
	tone, previousTone, scene, previousScene                      int
	reply, previousReply, grooveAttacks                           int
	step, previousStep                                            int
	onsetWeight                                                   float64
	lastSection, trigger                                          string
	studioLook                                                    studioDynamics
	studioHue                                                     studioHuePhrase
}

// One soft attack and a longer release. The generator is never invoked
// from the clock alone; the ages are reset only by a corroborated event.
func scoreEnvelope(age, attack, release float64) float64 {
	if age < attack {
		return smooth01(age / attack)
	}
	return 1 - smooth01((age-attack)/release)
}

func scoreTone(section string, a audioSnapshot) int {
	switch section {
	case "break":
		return toneBlue
	case "build":
		return toneRise
	case "drop":
		return toneDrop
	}
	// Give low-led, bright and intermediate passages different saturated looks.
	if a.Bass > a.High+.10 {
		return toneBass
	}
	if a.High > a.Bass+.10 {
		return toneBright
	}
	return toneBlue
}

func scoreScene(tone int) int {
	switch tone {
	case toneBass:
		return 0
	case toneBright:
		return 1
	case toneDrop, toneRise:
		return 2
	default:
		return 3
	}
}

func (s *musicalScore) tick(beats, bpm, dt float64, a audioSnapshot, valid, audible, downbeatClock bool, detected string, phrase float64, studio bool) scoreCue {
	if !valid {
		// A missing, invalid or paused input cannot schedule a hit, change a
		// colour or advance a chase. Resume from a clean detector window.
		s.initialized, s.live = false, false
		s.studioLook, s.studioHue = studioDynamics{}, studioHuePhrase{}
		return scoreCue{section: "break", trigger: "no_input"}
	}
	if !s.initialized || beats < s.lastBeat-.01 || beats-s.lastBeat > 1 {
		*s = musicalScore{
			initialized: true, lastBeat: beats, bassBed: a.Bass, lastBass: a.Bass, lastHigh: a.High,
			onsetAge: 4, goldAge: 4, flashAge: 4, sinceCue: 4, sinceShape: 4,
		}
	}
	// Do not catch up an interrupted render loop or scrubbed deck in one frame.
	advance := math.Max(0, math.Min(beats-s.lastBeat, bpm/60*dt*1.6))
	s.lastBeat = beats
	s.bassBed = approach(s.bassBed, a.Bass, dt, 8)
	weak := !audible || a.Level < .16 || (a.Level < .40 && a.Bass < .10) || (s.bassBed > .25 && a.Bass < .50*s.bassBed && a.Level < .58)
	if weak {
		s.quietBeats += advance
		if s.quietBeats >= 2 {
			s.rest = true
		}
	} else {
		s.quietBeats = 0
		// The slow bass reference will eventually decay in a long
		// break. Do not wake the heads merely because that baseline moved.
		if a.Level > .21 && (a.Bass > .14 || a.Level > .43 || a.High > .42) {
			s.rest = false
		}
	}
	if !audible {
		s.studioLook, s.studioHue = studioDynamics{}, studioHuePhrase{}
		s.lastSection = "break"
		s.grooveAttacks = 0
		s.onsetAge, s.goldAge, s.flashAge = 4, 4, 4
		s.lastBass, s.lastHigh = a.Bass, a.High
		s.hitHigh = a.Hit > .55
		return scoreCue{section: "break", trigger: "quiet"}
	}
	section := detected
	if s.rest || section == "" || section == "idle" {
		section = "break"
	}
	s.sinceCue += advance
	s.sinceShape += advance
	s.onsetAge += dt
	s.goldAge += dt
	s.flashAge += dt
	if !s.live {
		s.live = true
		s.tone = scoreTone(section, a)
		s.previousTone = s.tone
		s.scene = scoreScene(s.tone)
		s.previousScene = s.scene
		s.energyMark, s.bassMark, s.highMark = a.Level, a.Bass, a.High
		s.trigger = "input"
	}

	hitEdge := !s.hitHigh && a.Hit >= .60
	if a.Hit >= .60 {
		s.hitHigh = true
	} else if a.Hit <= .40 {
		s.hitHigh = false
	}
	bassRise, highRise := a.Bass-s.lastBass, a.High-s.lastHigh
	s.lastBass, s.lastHigh = a.Bass, a.High
	// The DSP's kick detector is not a tempo tracker. Real band attacks can
	// articulate material with little kick; neither path can arm hardware.
	bandEdge := a.Level >= .20 && ((a.Bass >= .25 && bassRise >= .065) || (a.High >= .28 && highRise >= .085))
	onset := section != "break" && s.onsetAge >= .18 && (hitEdge || bandEdge)
	downbeat := downbeatClock && (beats-4*math.Floor(beats/4) < .2 || beats-4*math.Floor(beats/4) > 3.85)
	if onset {
		s.onsetAge = 0
		s.onsetWeight = .78
		if hitEdge {
			s.onsetWeight = 1
		}
		s.previousStep, s.step = s.step, (s.step+1)%8
	}
	changedEnergy := math.Abs(a.Level-s.energyMark) >= .11 ||
		math.Abs((a.Bass-a.High)-(s.bassMark-s.highMark)) >= .22
	nextTone, cause := s.tone, ""
	switch {
	case section == "break" && s.lastSection != "break":
		nextTone, cause = toneBlue, "breath"
	case section != "break" && s.lastSection == "break":
		nextTone, cause = scoreTone(section, a), "return"
	case section == "drop" && s.lastSection != "drop" && onset:
		nextTone, cause = toneDrop, "drop_onset"
	case section == "build" && s.lastSection != "build" && s.sinceCue >= 2:
		nextTone, cause = toneRise, "rising_energy"
	case onset && s.sinceCue >= 2 && changedEnergy:
		nextTone, cause = scoreTone(section, a), "different_attack"
		if downbeat {
			cause = "downbeat_attack"
		}
	}
	nextReply := s.reply
	shapeHold := math.Max(4, math.Min(12, phrase/2))
	if studio {
		switch {
		case section != "groove" || s.lastSection != "groove" || cause != "":
			s.grooveAttacks = 0
			nextReply = 0
		case onset:
			s.grooveAttacks = min(8, s.grooveAttacks+1)
			// A held chord with no attacks is not an advancing cue. Let a
			// real attack near the deck's downbeat start the next reply; if
			// the groove is off-grid, use the eighth confirmed attack.
			if s.sinceCue >= 4 && s.sinceShape >= shapeHold &&
				(s.grooveAttacks >= 8 || (s.grooveAttacks >= 6 && downbeat)) {
				s.grooveAttacks, nextReply, cause = 0, 1-s.reply, "groove_reply"
			}
		}
	}
	if cause != "" {
		s.trigger = cause
		s.energyMark, s.bassMark, s.highMark = a.Level, a.Bass, a.High
		if (nextTone != s.tone || nextReply != s.reply) && (s.sinceCue >= 1 || cause == "breath" || cause == "return") {
			s.previousTone, s.tone, s.sinceCue = s.tone, nextTone, 0
			s.previousReply, s.reply = s.reply, nextReply
		}
	}
	if section != "break" && s.sinceShape >= shapeHold {
		// Follow a musical decision, not the phrase index or hit amplitude.
		next := scoreScene(s.tone)
		if studio && s.reply != 0 && section == "groove" {
			next = (next + 1) % 4
		}
		if next != s.scene {
			s.previousScene, s.scene, s.sinceShape = s.scene, next, 0
		}
	}
	s.lastSection = section
	if onset {
		special := cause == "drop_onset" || cause == "return" ||
			(downbeat && (hitEdge || changedEnergy))
		if special && s.goldAge >= .75 {
			s.goldAge = 0
		}
		if (special || ((section == "build" || section == "drop") && hitEdge)) && s.flashAge >= .85 {
			s.flashAge = 0
		}
	}
	pulse := scoreEnvelope(s.onsetAge, .045, .22) * s.onsetWeight
	gold := scoreEnvelope(s.goldAge, .085, .39)
	flash := scoreEnvelope(s.flashAge, .04, .13)
	if section == "break" {
		pulse, gold, flash = 0, 0, 0
	}
	var studioBase, studioPulse float64
	var hue studioHueCue
	if studio {
		hue = s.studioHue.tick(section, onset, downbeat, s.tone, dt)
		s.studioLook.update(section, onset, audible, s.onsetWeight, dt)
		studioBase = s.studioLook.base
		if section != "break" {
			studioPulse = s.studioLook.pulse
		}
	}
	return scoreCue{
		section: section, trigger: s.trigger, advance: advance, pulse: pulse, gold: gold, flash: flash,
		studioBase: studioBase, studioPulse: studioPulse, studioOnset: studio && onset, studioDownbeat: studio && downbeat,
		onset: onset, downbeat: downbeat,
		studioHue: hue,
		colorMix: smooth01(s.sinceCue / .12), shapeMix: smooth01(s.sinceShape / 4),
		tone: s.tone, previousTone: s.previousTone, reply: s.reply, previousReply: s.previousReply,
		scene: s.scene, previousScene: s.previousScene,
		step: s.step, previousStep: s.previousStep, stepMix: smooth01(s.onsetAge / .14),
	}
}
