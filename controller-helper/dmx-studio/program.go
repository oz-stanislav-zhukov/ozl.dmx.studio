package dmxstudio

import (
	"github.com/Cd1s/EngineX-OS/docs/mods/src/modkit"
	"math"
)

func validateProgram(c map[string]any) error {
	if c["showProgram"] != "phrases" && c["showProgram"] != "music" {
		return modkit.Bad("unknown show program")
	}
	for _, key := range []string{"showLasers", "showLEDStrobe", "showYellowStrobe"} {
		if _, ok := c[key].(bool); !ok {
			return modkit.Bad("%s must be boolean", key)
		}
	}
	if _, err := modkit.Number(c["showAccent"], 0, 1); err != nil {
		return err
	}
	if _, err := modkit.Integer(c["showYellowSpeed"], 0, 255); err != nil {
		return err
	}
	// The RGB strobe keys came later: older Studios do not send them.
	if raw, exists := c["showStrobe"]; exists {
		if _, ok := raw.(bool); !ok {
			return modkit.Bad("showStrobe must be boolean")
		}
	}
	if raw, exists := c["showStrobeSpeed"]; exists {
		if _, err := modkit.Integer(raw, 0, 255); err != nil {
			return err
		}
	}
	return nil
}
func (f *Feature) prepareProgram(fr *showFrame, c map[string]any, beats, now float64) {
	if c["showProgram"] != "music" || c["musicMode"] == "beat" {
		return
	}
	fr.music = true
	fr.studio = studioOwnsLights(c)
	s := f.audio.snapshot()
	bpm := f.clock.bpm
	if f.clock.deck == 0 || bpm <= 0 {
		bpm = num(c["bpm"])
	}
	playing := f.clock.deck == 0 || f.clock.playing
	audioOK := validScoreAudio(s)
	valid := audioOK && playing && !math.IsNaN(beats) && !math.IsInf(beats, 0) && !math.IsNaN(now) && !math.IsInf(now, 0)
	if !valid {
		s = audioSnapshot{}
	}
	fr.fresh = valid && s.Level > .01 && s.State != "silent"
	fr.director = f.perf.director.update(directorInput{Tune: fr.tune, EnergeticStudio: fr.studio && fr.style == "energetic", Overview: fr.loudPlace(), SoftOverview: fr.quietPlace(), Beats: beats, Seconds: now, BPM: bpm, Level: s.Level, Bass: s.Bass, Mid: s.Mid, High: s.High, Hit: s.Hit, Fresh: s.Available, Playing: playing})
	if fr.director.BassRun {
		fr.trackRank = -1
	}
	fr.cue = f.perf.score.tick(beats, bpm, fr.dt, s, valid, fr.fresh, f.clock.deck != 0 && playing, fr.director.Stage, fr.phrase, studioOwnsLights(c))
	if fr.studio && fr.fresh {
		if beats < f.perf.look.beats-.1 || beats-f.perf.look.beats > 1 {
			f.perf.response = liveResponse{}
		}
		fr.look = f.perf.look.tick(fr, beats)
		if fr.style != "energetic" {
			fr.look = phraseLook{build: fr.look.build}
		}
		f.perf.response.update(fr, s)
		fr.response = f.perf.response
		if fr.style == "energetic" {
			fr.director.LaserSide = fr.response.laserSide
		}
	} else {
		f.perf.response = liveResponse{}
		f.perf.look = phraseLook{}
	}
	// Count silence using real time, since a paused deck stops advancing beats.
	// A missing audio tap or stale clock is not a musical pause.
	clockOK := f.clock.deck > 0 && now >= f.clock.updated && now-f.clock.updated <= clockStale
	if fr.studio && fr.style == "energetic" && f.Running && audioOK && clockOK && !fr.response.motion {
		f.perf.quietTime = math.Min(7, f.perf.quietTime+math.Min(.1, fr.dt))
		fr.drift = smooth01((f.perf.quietTime - 5) / 2)
	} else {
		f.perf.quietTime = 0
	}
	f.perf.directorState = fr.director
	f.perf.kick.tick(fr)
	fr.kick = f.perf.kick
	f.perf.directorState.Stage = fr.cue.section
	f.perf.scoreTrigger = fr.cue.trigger
	fr.period = math.Max(num(c["speed"]), math.Max(8, fr.director.MotionPeriod))
	if studioOwnsLights(c) {
		// Stage-led music stays within the same motor slew limits. This
		// trims the exceptionally long steady cycles, not the motor rails.
		fr.period = math.Max(8, fr.period*.72)
	}
	if fr.fresh {
		fr.energy = s.Level
	} else {
		fr.energy = 0
	}
	if fr.fresh && fr.cue.section != "break" {
		f.perf.cycle += fr.cue.advance / fr.period
	}
	fr.cycle = f.perf.cycle
}
func (f *Feature) programAccents(fr *showFrame, c map[string]any, out map[string]int) {
	for _, key := range []string{"laserRed1", "laserRed2", "laserGreen1", "laserGreen2", "yellowStrobe", "strobe"} {
		out[key] = 0
	}
	if !fr.music {
		return
	}
	strength := num(c["showAccent"])
	factor := .45 + .55*fr.energy
	switch fr.director.Stage {
	case "idle", "break":
		factor *= .4
	case "build":
		factor *= .75 + .25*fr.director.Accent
	case "drop":
		factor = math.Min(1, factor+.2*strength)
	}
	if !fr.fresh {
		factor = 0
	}
	out["intensity"] = int(clamp255(num(c["intensity"]) * factor))
	out["dimmer"] = out["intensity"]
	live := f.Running && fr.fresh
	if armed, _ := c["showLEDStrobe"].(bool); armed && live && fr.director.LEDFlashGate {
		out["intensity"] = int(clamp255(num(c["intensity"])))
		out["dimmer"] = out["intensity"]
		out["red"], out["green"], out["blue"] = int(num(c["red"])), int(num(c["green"])), int(num(c["blue"]))
		out["white"] = int(clamp255(num(c["white"]) * strength))
	}
	if armed, _ := c["showLEDStrobe"].(bool); armed && live && !fr.director.LEDFlashGate && (fr.director.Stage == "drop" || fr.director.Stage == "build") {
		out["intensity"] = int(float64(out["intensity"]) * .15)
		out["dimmer"] = out["intensity"]
	}
	if fr.director.Stage != "drop" || fr.cue.section != "drop" || strength <= 0 {
		return
	}
	if armed, _ := c["showLasers"].(bool); armed && live && fr.director.LaserGate {
		if fr.director.LaserSide == 0 {
			out["laserRed1"], out["laserRed2"] = 255, 255
		} else {
			out["laserGreen1"], out["laserGreen2"] = 255, 255
		}
	}
	if armed, _ := c["showYellowStrobe"].(bool); armed && live && fr.director.YellowGate {
		out["yellowStrobe"] = int(num(c["showYellowSpeed"]))
	}
	// The RGB strobe flashes in the same drop bursts, only when armed.
	if armed, _ := c["showStrobe"].(bool); armed && live && fr.director.YellowGate {
		out["strobe"] = int(num(c["showStrobeSpeed"]))
	}
}
