package dmxstudio

import "math"

const spiderDropReach = 100

type spiderPoseState struct {
	initialized, outside bool
	lastPan, lastTilt    int
	crossing             bool
	phase, drive         float64
	axes                 [2]float64
}

// Keep the leg sweep independent of individual kick amplitudes.
func (fr *showFrame) holdSpiderPose(pos *showPos, c map[string]any, bank int) {
	pos.panV, pos.tiltV = 0, 0
	st := &pos.spider
	if !st.initialized || pos.panByte != st.lastPan || pos.tiltByte != st.lastTilt {
		*st = spiderPoseState{initialized: true, lastPan: pos.panByte, lastTilt: pos.tiltByte, axes: [2]float64{float64(pos.panByte), float64(pos.tiltByte)}}
		st.outside = math.Abs(st.axes[0]-num(c["pan"])/256) > .85*num(c["width"])/256+1 || math.Abs(st.axes[1]-num(c["tilt"])/256) > .85*num(c["height"])/256+1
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
		if fr.studio && fr.style == "energetic" && fr.driveSection() == "drop" {
			// Two beats to each opposite target, independent of individual hits.
			// Start toward the far side and cap each frame even on a deck seek.
			if !st.crossing {
				st.phase = 0
				if st.axes[0] > num(c["pan"])/256 {
					st.phase = .5
				}
			}
			st.crossing = true
			st.phase = math.Mod(st.phase+beats/4, 1)
			sign := 1.
			if st.phase >= .5 {
				sign = -1
			}
			for i, keys := range [...][2]string{{"pan", "width"}, {"tilt", "height"}} {
				center := num(c[keys[0]]) / 256
				reach := math.Min(90, math.Min(2.2*num(c[keys[1]])/256, math.Min(center, 255-center)))
				aim := center + float64(1-2*i)*sign*reach
				st.axes[i] = slewTo(st.axes[i], aim, 180*dt)
			}
		} else {
			if st.crossing {
				st.phase = 0
				st.crossing = false
			}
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
