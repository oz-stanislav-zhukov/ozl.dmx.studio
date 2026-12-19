package dmxstudio

import "math"

type directorInput struct {
	Beats, Seconds, BPM, Level, Bass, Mid, High, Hit float64
	Overview, SoftOverview                           bool
	Fresh, Playing                                   bool
}
type directorOutput struct {
	Stage                          string
	MotionPeriod, ColorMix, Accent float64
	LEDPattern, LaserSide          int
	LaserGate, LEDFlashGate        bool
}
type showDirector struct {
	initialized, quietSeen, previousHit                                                   bool
	lastSec, lastBeat, fast, slow, riseSince, quietSince, stageBeat, dropUntil, coolUntil float64
	lastKick, bassBed                                                                     float64
	dipSince                                                                              float64
	lastLaser, lastFlash, laserUntil, flashUntil                                          float64
	period, color, accent                                                                 float64
	stage                                                                                 string
}

func approach(current, target, dt, tau float64) float64 {
	return target + (current-target)*math.Exp(-dt/tau)
}
func (d *showDirector) update(in directorInput) directorOutput {
	if math.IsNaN(in.Seconds) || math.IsInf(in.Seconds, 0) || math.IsNaN(in.Beats) || math.IsInf(in.Beats, 0) {
		return directorOutput{Stage: "idle", MotionPeriod: 32}
	}
	level := unit(in.Level)
	if math.IsNaN(level) {
		level = 0
	}
	if !d.initialized || in.Seconds < d.lastSec || in.Beats < d.lastBeat-1 || in.Beats > d.lastBeat+2 {
		*d = showDirector{initialized: true, lastSec: in.Seconds, lastBeat: in.Beats, fast: level, slow: level, stage: "break", stageBeat: in.Beats, quietSince: in.Seconds, riseSince: in.Beats, lastKick: math.Inf(-1), bassBed: in.Bass, lastLaser: math.Inf(-1), lastFlash: math.Inf(-1), period: 32}
	}
	dt := math.Max(0, math.Min(.2, in.Seconds-d.lastSec))
	d.lastSec, d.lastBeat = in.Seconds, in.Beats
	bpm := in.BPM
	if math.IsNaN(bpm) || bpm < 30 || bpm > 300 {
		bpm = 120
	}
	audible := in.Fresh && in.Playing && level > .05
	if !audible {
		if in.Seconds-d.quietSince >= math.Max(.8, 120/bpm) {
			d.quietSeen = true
		}
		d.lastKick = math.Inf(-1)
		d.stage = "break"
		d.stageBeat = in.Beats
		d.laserUntil, d.flashUntil = 0, 0
	} else {
		d.quietSince = in.Seconds
	}
	previousFast := d.fast
	d.fast = approach(d.fast, level, dt, .35)
	d.slow = approach(d.slow, level, dt, 8)
	rise := d.fast - d.slow
	// A DJ breakdown is rarely silence: the mix just gets ~40% quieter than
	// its recent average. Four beats of that counts like a quiet moment, so
	// the energy return after it can be a drop.
	if !audible || d.fast >= .6*d.slow {
		d.dipSince = in.Beats
	} else if in.Beats-d.dipSince >= 4 {
		d.quietSeen = true
	}
	if rise < .04 || dt == 0 || d.fast-previousFast < .008*dt {
		d.riseSince = in.Beats
	}
	edge := in.Hit > .55 && !d.previousHit
	d.previousHit = in.Hit > .55
	// A loud overview can support a drop, but never substitutes for live rhythm.
	d.bassBed = approach(d.bassBed, in.Bass, dt, .55)
	vocal := in.Beats-d.lastKick > 1.35 && in.Mid > .16 && d.bassBed < .48*in.Mid && in.Bass < .18
	kick := audible && edge && !vocal && !in.SoftOverview && (in.Bass >= .16 || in.Mid == 0 && in.Bass == 0)
	gap := in.Beats - d.lastKick
	confirmed := kick && gap >= .32 && gap <= 2.25
	if kick && gap >= .32 {
		d.lastKick = in.Beats
	}
	if in.SoftOverview || vocal {
		d.lastKick = math.Inf(-1)
	}
	change := func(stage string) {
		if d.stage != stage {
			d.stage = stage
			d.stageBeat = in.Beats
		}
	}
	if audible {
		if d.stage == "drop" && (vocal || in.SoftOverview || in.Beats-d.lastKick > 2.5 || in.Beats >= d.dropUntil && !in.Overview) {
			change("groove")
			d.coolUntil = in.Beats + 8
		}
		if d.stage != "drop" {
			if d.stage == "break" {
				change("groove")
			}
			if !vocal && !in.SoftOverview && rise > .04 && in.Beats-d.riseSince >= 2 && level > .2 {
				change("build")
			}
			if confirmed && in.Beats >= d.coolUntil && (in.Overview || rise > .08 && (d.quietSeen || d.stage == "build")) {
				change("drop")
				d.dropUntil = in.Beats + 8
				d.quietSeen = false
			}
			if d.stage == "build" && (vocal || in.SoftOverview || rise < .015 || in.Beats-d.stageBeat > 16) {
				change("groove")
			}
		}
	}
	period, color, accent := 32.0, .05, 0.0
	switch d.stage {
	case "groove":
		period, color, accent = 16, .2, .25
	case "build":
		period, color, accent = 12, .6, .6
	case "drop":
		period, color, accent = 8, 1, 1
	}
	d.period = approach(d.period, period, dt, 1.5)
	d.color = approach(d.color, color, dt, 1)
	d.accent = approach(d.accent, accent, dt, .3)
	if kick || audible && edge && d.stage == "build" && !vocal && !in.SoftOverview {
		if d.stage == "drop" && in.Seconds-d.lastLaser >= 1 {
			d.lastLaser = in.Seconds
			d.laserUntil = in.Seconds + .12
		}
		if (d.stage == "drop" || d.stage == "build") && in.Seconds-d.lastFlash >= .4 {
			d.lastFlash = in.Seconds
			d.flashUntil = in.Seconds + .08
		}
	}
	out := directorOutput{Stage: d.stage, MotionPeriod: math.Max(8, math.Min(32, d.period)), ColorMix: unit(d.color), Accent: unit(d.accent), LEDPattern: positiveIndex(int(math.Floor(in.Beats/16)), 4), LaserSide: positiveIndex(int(math.Floor(in.Beats/4)), 2)}
	if audible {
		out.LaserGate = d.stage == "drop" && in.Seconds < d.laserUntil
		out.LEDFlashGate = (d.stage == "build" || d.stage == "drop") && in.Seconds < d.flashUntil
	} else {
		out.Accent = 0
	}
	return out
}
