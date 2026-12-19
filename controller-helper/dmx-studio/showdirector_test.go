package dmxstudio

import (
	"math"
	"testing"
	"time"
)

func TestDirectorTimelineAndGates(t *testing.T) {
	var d showDirector
	drops := 0
	previous := ""
	lastDrop := -100.0
	laserFrames, flashFrames := 0, 0
	for i := 0; i < 600; i++ {
		sec := float64(i) / 30
		level := .65
		if sec < 2 || (sec >= 8 && sec < 10) {
			level = 0
		}
		hit := 0.0
		if i%15 < 2 {
			hit = 1
		}
		out := d.update(directorInput{Seconds: sec, Beats: sec * 2, BPM: 120, Level: level, Hit: hit, Fresh: true, Playing: true})
		if out.MotionPeriod < 8 || out.MotionPeriod > 32 || math.IsNaN(out.ColorMix) || out.ColorMix < 0 || out.ColorMix > 1 || out.Accent < 0 || out.Accent > 1 {
			t.Fatal("director escaped bounds", out)
		}
		if out.Stage == "drop" && previous != "drop" {
			drops++
			if sec*2-lastDrop < 16 {
				t.Fatal("drop storm")
			}
			lastDrop = sec * 2
		}
		if out.LaserGate {
			laserFrames++
		}
		if out.LEDFlashGate {
			flashFrames++
		}
		if level == 0 && (out.LaserGate || out.LEDFlashGate) {
			t.Fatal("silent accents")
		}
		previous = out.Stage
	}
	if drops < 1 || drops > 2 {
		t.Fatal("quiet to energy transition not detected", drops)
	}
	if laserFrames == 0 || laserFrames > 90 || flashFrames == 0 || flashFrames > 150 {
		t.Fatal("accent duty not bounded", laserFrames, flashFrames)
	}
	for _, input := range []directorInput{{Seconds: 21, Beats: 42, Level: 1, Hit: 1, Playing: true}, {Seconds: 22, Beats: 44, Level: 1, Hit: 1, Fresh: true}, {Seconds: 1, Beats: 0, Fresh: false}} {
		out := d.update(input)
		if out.LaserGate || out.LEDFlashGate || out.Accent != 0 {
			t.Fatal("stale or paused accents")
		}
	}
}
func TestSteadyKicksDoNotCreateDrops(t *testing.T) {
	var d showDirector
	for i := 0; i < 900; i++ {
		hit := 0.0
		if i%15 == 0 {
			hit = 1
		}
		out := d.update(directorInput{Seconds: float64(i) / 30, Beats: float64(i) / 15, BPM: 120, Level: .6, Hit: hit, Fresh: true, Playing: true})
		if out.Stage == "drop" {
			t.Fatal("a steady kick became a drop")
		}
	}
}
func TestArmedProgramAndFailClosed(t *testing.T) {
	f := showFeature(t)
	f.Config["showProgram"], f.Config["showStyle"], f.Config["musicMode"] = "music", "energetic", "hybrid"
	f.Config["showLasers"], f.Config["showLEDStrobe"], f.Config["showYellowStrobe"], f.Config["showYellowSpeed"] = true, true, true, 87.0
	f.Running = true
	seenLaser, seenYellow := false, false
	for i := 0; i < 300; i++ {
		level := .8
		if i < 60 {
			level = 0
		}
		hit := 0.0
		if i%15 < 2 {
			hit = 1
		}
		f.audio.publish(audioSnapshot{Available: true, Enabled: true, Level: level, Response: level, Hit: hit}, time.Now(), f.audio.generation)
		frame := f.Render(float64(i) / 30)[1]
		for _, ch := range []int{17, 18, 22, 32} {
			if frame[ch] != 0 {
				t.Fatal("rotation/strobe/macro channel changed", ch+1)
			}
		}
		for ch := 27; ch <= 30; ch++ {
			seenLaser = seenLaser || frame[ch] > 0
		}
		if frame[31] != 0 && frame[31] != 87 {
			t.Fatal("yellow speed changed")
		}
		seenYellow = seenYellow || frame[31] > 0
	}
	if !seenLaser || !seenYellow {
		t.Fatal("armed accents never rendered")
	}
	f.Running = false
	f.audio.publish(audioSnapshot{Available: true, Level: 1, Hit: 1}, time.Now(), f.audio.generation)
	frame := f.Render(10)[1]
	for ch := 27; ch <= 31; ch++ {
		if frame[ch] != 0 {
			t.Fatal("stopped show enabled optical effects")
		}
	}
	f.Running = true
	f.audio.publish(audioSnapshot{Available: true, Level: 1, Hit: 1}, time.Now().Add(-time.Second), f.audio.generation)
	frame = f.Render(10.03)[1]
	for ch := 27; ch <= 31; ch++ {
		if frame[ch] != 0 {
			t.Fatal("stale audio enabled optical effects")
		}
	}
}

type capturedOutput struct {
	frames [][]byte
	closed bool
}

func (c *capturedOutput) send(frame []byte) error {
	c.frames = append(c.frames, append([]byte{}, frame...))
	return nil
}
func (c *capturedOutput) close() { c.closed = true }
func TestBlackoutHoldsMotorsAndDarkensEverythingElse(t *testing.T) {
	f := showFeature(t)
	patch, _ := objects(f.Config["patch"])
	sent := f.Render(1)
	sent[1][0], sent[1][1], sent[1][15], sent[1][16], sent[1][19], sent[1][20] = 140, 150, 133, 135, 123, 121
	f.lastOutputFrames = sent
	f.lastOutputSignature = patchSignature(patch)
	f.frames = f.Render(30)
	adapter := &capturedOutput{}
	f.Routes = []route{{output: map[string]any{"universe": 1.0, "protocol": "ftdi"}, adapter: adapter}}
	f.Running = true
	f.Blackout()
	if !adapter.closed || len(adapter.frames) != 3 || f.Running {
		t.Fatal("blackout lifecycle failed")
	}
	positions := map[int]byte{0: 140, 1: 150, 15: 133, 16: 135, 19: 123, 20: 121}
	for _, frame := range adapter.frames {
		for i, value := range frame {
			if expected, ok := positions[i]; ok {
				if value != expected {
					t.Fatal("blackout reset motor", i+1)
				}
			} else if value != 0 {
				t.Fatal("blackout left light/effect enabled", i+1)
			}
		}
	}
	f.seedShowMotors()
	pos := f.perf.pos[[2]int{1, 16}]
	if int(pos.pan) != 133*256 || pos.panV != 0 {
		t.Fatal("start did not seed from last real motor position")
	}
}

func TestOverviewNeedsRepeatedKicks(t *testing.T) {
	var d showDirector
	for i := 0; i < 150; i++ {
		bass, hit := .06, 0.
		if i == 15 || i == 75 || i == 90 {
			bass, hit = .8, 1
		}
		if i >= 75 && i < 105 {
			bass = .6
		}
		out := d.update(directorInput{Beats: float64(i) / 15, Seconds: float64(i) / 30, BPM: 120, Level: .6, Bass: bass, Mid: .52, Hit: hit, Overview: true, Fresh: true, Playing: true})
		if i < 90 && (out.Stage == "drop" || out.LaserGate) {
			t.Fatal("unconfirmed drop", i)
		}
		if i == 90 && (out.Stage != "drop" || !out.LaserGate) {
			t.Fatal("missed entry", out)
		}
		if i > 130 && out.Stage == "drop" {
			t.Fatal("vocal remained in drop")
		}
	}
}

func TestPhraseOpticsStayInDrop(t *testing.T) {
	f := showFeature(t)
	f.Running = true
	c := map[string]any{"showAccent": 1., "showLasers": true, "showYellowStrobe": true, "showYellowSpeed": 201.}
	fr := showFrame{music: true, fresh: true, director: directorOutput{LaserGate: true, YellowGate: true}}
	out := map[string]int{}
	for _, section := range []string{"break", "groove", "build", "drop"} {
		fr.cue.section, fr.director.Stage = section, section
		for side := 0; side < 2; side++ {
			fr.director.LaserSide = side
			f.programAccents(&fr, c, out)
			for i, key := range []string{"laserRed1", "laserRed2", "laserGreen1", "laserGreen2", "yellowStrobe"} {
				want := 0
				if section == "drop" {
					if i == 4 {
						want = 201
					} else if i/2 == side {
						want = 255
					}
				}
				if out[key] != want {
					t.Fatal(section, side, key, out[key])
				}
			}
		}
	}
}

func TestYellowKickIndependentOfOtherOptics(t *testing.T) {
	f := showFeature(t)
	f.Running = true
	c := map[string]any{"showAccent": 1., "showYellowStrobe": true, "showYellowSpeed": 201.}
	var d showDirector
	out := map[string]int{}
	count := 0
	for i := 0; i < 60; i++ {
		now := float64(i) / frameRate
		hit := 0.
		if i == 15 || i == 29 {
			hit = 1
		}
		dir := d.update(directorInput{BPM: 128, Beats: now * 128 / 60, Seconds: now, Level: .66, Bass: .56, Mid: .61, Hit: hit, Fresh: true, Playing: true, Overview: true})
		fr := showFrame{music: true, fresh: true, director: dir, cue: scoreCue{section: dir.Stage}}
		f.programAccents(&fr, c, out)
		if out["yellowStrobe"] != 0 {
			if i < 29 || i > 34 || out["yellowStrobe"] != 201 {
				t.Fatal(i, out)
			}
			count++
		}
		if i == 30 {
			c["showYellowStrobe"] = false
			f.programAccents(&fr, c, out)
			if out["yellowStrobe"] != 0 {
				t.Fatal("disabled yellow")
			}
			c["showYellowStrobe"] = true
		}
	}
	if count != 6 {
		t.Fatal("expected six yellow frames", count)
	}
}
