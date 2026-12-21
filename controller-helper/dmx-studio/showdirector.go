package dmxstudio

import "math"

type directorInput struct {
	Tune                                             tuning
	Beats, Seconds, BPM, Level, Bass, Mid, High, Hit float64
	EnergeticStudio                                  bool
	Overview, SoftOverview                           bool
	DeepQuiet                                        bool // the quietest part of the track: kicks there are no drop
	Fresh, Playing                                   bool
}
type directorOutput struct {
	Stage                               string
	MotionPeriod, ColorMix, Accent      float64
	LEDPattern, LaserSide               int
	BassRun, Kick                       bool
	LaserGate, LEDFlashGate, YellowGate bool
}
type showDirector struct {
	runHits                                                                               int
	runBeat                                                                               float64
	initialized, quietSeen, previousHit                                                   bool
	lastSec, lastBeat, fast, slow, riseSince, quietSince, stageBeat, dropUntil, coolUntil float64
	lastKick, bassBed                                                                     float64
	dipSince                                                                              float64
	lastLaser, lastFlash, laserUntil, flashUntil, yellowUntil                             float64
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
	climb := in.Tune.at("mode.build.rise") / 100
	if rise < climb || dt == 0 || d.fast-previousFast < .008*dt {
		d.riseSince = in.Beats
	}
	edge := in.Hit > .55 && !d.previousHit
	d.previousHit = in.Hit > .55
	hits, runBass := int(math.Round(in.Tune.at("mode.drop.hits"))), in.Tune.at("mode.drop.bass")/100
	// A mastered track can have almost constant RMS and a low overview
	// rank even during a kick train. Require several separate low-end attacks.
	if !audible || !in.EnergeticStudio || in.Beats-d.runBeat > 1.65 || in.Bass < math.Min(.26, runBass) && in.Beats-d.runBeat > .65 {
		d.runHits = 0
	}
	if audible && in.EnergeticStudio && edge && level >= in.Tune.at("mode.drop.level")/100 && in.Bass >= runBass && in.Bass >= .76*in.Mid && (d.runHits == 0 || in.Beats-d.runBeat >= .38) {
		d.runHits = min(hits, d.runHits+1)
		d.runBeat = in.Beats
	}
	run := d.runHits >= hits
	// A kick run outweighs a soft overview, but not the very quietest part of
	// the track: a calm section that keeps its kick is still calm.
	soft := in.SoftOverview && (!run || in.DeepQuiet)
	// A loud overview can support a drop, but never substitutes for live rhythm.
	d.bassBed = approach(d.bassBed, in.Bass, dt, .55)
	vocal := in.Beats-d.lastKick > 1.35 && in.Mid > .16 && d.bassBed < .48*in.Mid && in.Bass < .18
	kick := audible && edge && !vocal && !soft && (in.Bass >= in.Tune.at("mode.drop.kick")/100 || in.Mid == 0 && in.Bass == 0)
	gap := in.Beats - d.lastKick
	confirmed := kick && gap >= .32 && gap <= 2.25
	if kick && gap >= .32 {
		d.lastKick = in.Beats
	}
	if soft || vocal {
		d.lastKick = math.Inf(-1)
	}
	change := func(stage string) {
		if d.stage != stage {
			d.stage = stage
			d.stageBeat = in.Beats
		}
	}
	if audible {
		if d.stage == "drop" && (vocal || soft || in.Beats-d.lastKick > in.Tune.at("mode.drop.miss") || in.Beats >= d.dropUntil && !in.Overview && !run) {
			change("groove")
			d.coolUntil = in.Beats + in.Tune.at("mode.drop.rest")
		}
		if d.stage != "drop" {
			if d.stage == "break" {
				change("groove")
			}
			if !vocal && !soft && rise > climb && in.Beats-d.riseSince >= in.Tune.at("mode.build.beats") && level > in.Tune.at("mode.build.level")/100 {
				change("build")
			}
			contrast := in.Overview || rise > .08 && (d.quietSeen || d.stage == "build")
			if (run && kick) || (confirmed && in.Beats >= d.coolUntil && contrast) {
				change("drop")
				d.dropUntil = in.Beats + in.Tune.at("mode.drop.hold")
				d.quietSeen = false
			}
			if d.stage == "build" && (vocal || soft || rise < math.Min(.015, climb) || in.Beats-d.stageBeat > in.Tune.at("mode.build.max")) {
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
	if kick || audible && edge && d.stage == "build" && !vocal && !soft {
		if d.stage == "drop" && in.Seconds-d.lastLaser >= 1 {
			d.lastLaser = in.Seconds
			hold := .12
			if in.EnergeticStudio {
				hold = math.Min(.55, 60/bpm)
			}
			d.laserUntil = in.Seconds + hold
		}
		if (d.stage == "drop" || d.stage == "build") && in.Seconds-d.lastFlash >= .4 {
			d.lastFlash = in.Seconds
			d.flashUntil = in.Seconds + .08
			if d.stage == "drop" && kick {
				// The yellow channel selects a hardware strobe speed. Give the
				// fixture time to pulse without extending the RGB or laser gates.
				d.yellowUntil = in.Seconds + math.Min(.22, 24/bpm)
			}
		}
	}
	if d.stage != "drop" {
		d.yellowUntil = 0
	}
	out := directorOutput{BassRun: run, Kick: kick, Stage: d.stage, MotionPeriod: math.Max(8, math.Min(32, d.period)), ColorMix: unit(d.color), Accent: unit(d.accent), LEDPattern: positiveIndex(int(math.Floor(in.Beats/16)), 4), LaserSide: positiveIndex(int(math.Floor(in.Beats/4)), 2)}
	if audible {
		out.YellowGate = d.stage == "drop" && in.Seconds < d.yellowUntil
		out.LaserGate = d.stage == "drop" && in.Seconds < d.laserUntil
		out.LEDFlashGate = (d.stage == "build" || d.stage == "drop") && in.Seconds < d.flashUntil
	} else {
		out.Accent = 0
	}
	return out
}
