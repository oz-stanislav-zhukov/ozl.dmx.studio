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
	return nil
}
func (f *Feature) prepareProgram(fr *showFrame, c map[string]any, beats, now float64) {
	if c["showProgram"] != "music" || c["musicMode"] == "beat" {
		return
	}
	fr.music = true
	s := f.audio.snapshot()
	fr.fresh = s.Available && s.Level > .01
	bpm := f.clock.bpm
	if bpm <= 0 {
		bpm = num(c["bpm"])
	}
	playing := f.clock.deck == 0 || f.clock.playing
	fr.director = f.perf.director.update(directorInput{Beats: beats, Seconds: now, BPM: bpm, Level: s.Level, Bass: s.Bass, Mid: s.Mid, High: s.High, Hit: s.Hit, Fresh: s.Available, Playing: playing})
	f.perf.directorState = fr.director
	fr.period = math.Max(num(c["speed"]), math.Max(8, fr.director.MotionPeriod))
	if fr.fresh {
		fr.energy = s.Level
	} else {
		fr.energy = 0
	}
	f.perf.cycle += bpm / 60 * fr.dt / fr.period
	fr.cycle = f.perf.cycle
}
func (f *Feature) programAccents(fr *showFrame, c map[string]any, out map[string]int) {
	for _, key := range []string{"laserRed1", "laserRed2", "laserGreen1", "laserGreen2", "yellowStrobe"} {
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
	if armed, _ := c["showLasers"].(bool); armed && live && fr.director.LaserGate {
		if fr.director.LaserSide == 0 {
			out["laserRed1"], out["laserGreen2"] = 255, 255
		} else {
			out["laserRed2"], out["laserGreen1"] = 255, 255
		}
	}
	if armed, _ := c["showYellowStrobe"].(bool); armed && live && (fr.director.LaserGate || fr.director.LEDFlashGate) {
		out["yellowStrobe"] = int(num(c["showYellowSpeed"]))
	}
}
