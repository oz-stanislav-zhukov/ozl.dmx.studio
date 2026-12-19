package dmxstudio

import "math"

const spiderDropReach = 100

type spiderPoseState struct {
	initialized, outside bool
	lastPan, lastTilt    int
	live                 [2]liveAxis
	phase, drive         float64
	axes                 [2]float64
}

// Keep the leg sweep independent of individual kick amplitudes.
func (fr *showFrame) holdSpiderPose(pos *showPos, c map[string]any, bank int) {
	pos.panV, pos.tiltV = 0, 0
	st := &pos.spider
	reachCap := fr.tune.at("spider.move.reach")
	if pos.manualReturn > 0 {
		pos.manualReturn = math.Max(0, pos.manualReturn-fr.dt)
		return
	}
	if !st.initialized || pos.panByte != st.lastPan || pos.tiltByte != st.lastTilt {
		*st = spiderPoseState{initialized: true, lastPan: pos.panByte, lastTilt: pos.tiltByte, axes: [2]float64{float64(pos.panByte), float64(pos.tiltByte)}}
		// A stop can leave the Spider anywhere in its previous drop window.
		scale := .85
		if fr.studio {
			scale = 2.2
		}
		st.outside = math.Abs(st.axes[0]-num(c["pan"])/256) > math.Min(reachCap, scale*num(c["width"])/256)+1 || math.Abs(st.axes[1]-num(c["tilt"])/256) > math.Min(reachCap, scale*num(c["height"])/256)+1
	} else if !st.outside && fr.fresh && (fr.studio || fr.cue.section != "break") {

		dt := math.Max(0, math.Min(fr.dt, 1/frameRate))
		target := 0.
		switch fr.driveSection() {
		case "build":
			target = .2 + .42*fr.look.build
		case "drop":
			target = 1
		}
		beats := dt * fr.bpm / 60
		st.drive = approach(st.drive, target, beats, 2)
		if fr.studio {
			for i, keys := range [...][2]string{{"pan", "width"}, {"tilt", "height"}} {
				center := num(c[keys[0]]) / 256
				scale := .85 + 1.35*st.drive
				if fr.driveSection() == "drop" {
					scale = 2.2
				}
				reach := math.Min(reachCap, math.Min(scale*num(c[keys[1]])/256, math.Min(center, 255-center)))
				st.axes[i] = st.live[i].move(fr, bank*6+i, st.axes[i], center, reach)
			}
		} else {
			// One crossing takes eight beats in a break, four in a drop.
			st.phase = math.Mod(st.phase+beats*(1+st.drive)/16, 1)
			wave := math.Sin(2 * math.Pi * st.phase)
			if bank%2 != 0 {
				wave = -wave
			}
			for i, keys := range [...][2]string{{"pan", "width"}, {"tilt", "height"}} {
				center, half := num(c[keys[0]])/256, .85*num(c[keys[1]])/256
				reach := math.Min(30, half) + st.drive*(math.Min(spiderDropReach, 2.4*half)-math.Min(30, half))
				reach = math.Min(reach, math.Min(center, 255-center))
				aim := center + float64(1-2*i)*wave*reach
				limit := (40 + 5*st.drive) * dt
				st.axes[i] += math.Max(-limit, math.Min(limit, aim-st.axes[i]))
			}
		}
		st.lastPan, st.lastTilt = int(math.Round(st.axes[0])), int(math.Round(st.axes[1]))
	}
	if st.outside && pos.recall && fr.studio && fr.fresh {
		// A fader can leave a leg beyond the show's window: walk it back in.
		st.outside = false
		step := 40 * math.Max(0, math.Min(fr.dt, 1/frameRate))
		for i, keys := range [...][2]string{{"pan", "width"}, {"tilt", "height"}} {
			off := st.axes[i] - num(c[keys[0]])/256
			if edge := math.Min(reachCap, 2.2*num(c[keys[1]])/256); math.Abs(off) > edge {
				st.axes[i] -= math.Copysign(math.Min(step, math.Abs(off)-edge), off)
				st.outside = st.outside || math.Abs(off)-edge > step
			}
		}
		st.lastPan, st.lastTilt = int(math.Round(st.axes[0])), int(math.Round(st.axes[1]))
	}
	pos.recall = pos.recall && st.outside
	pos.pan, pos.tilt = float64(st.lastPan*256), float64(st.lastTilt*256)
}

func (f *Feature) isStudioSpider(c, fx map[string]any, scored bool) bool {
	if !scored || pyStr(fx["profile"]) != "LED Mini Spider 15CH Show" {
		return false
	}
	profile := "LED Mini Spider 15CH Show"
	known, active := knownManualLayouts[profile], f.customProfiles[profile]
	if len(known) != 15 || len(active) != len(known) {
		return false
	}
	for i, source := range known {
		if active[i].Source != source {
			return false
		}
	}
	return true
}
