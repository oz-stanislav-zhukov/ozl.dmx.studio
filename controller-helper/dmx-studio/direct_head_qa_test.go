package dmxstudio

import (
	"bytes"
	"encoding/json"
	"testing"
)

func TestOrdinaryManualExactFourKnownAxesWithoutSavedEnable(t *testing.T) {
	for _, tc := range []struct {
		key          manualFixture
		axis         string
		slot, change int
	}{
		{spiderManual, "pan", 0, 18}, {spiderManual, "tilt", 1, -12},
		{headManual, "pan", 15, 15}, {headManual, "tilt", 16, -15},
	} {
		t.Run(tc.key.Profile+"/"+tc.axis, func(t *testing.T) {
			f, out := positionFixture(t)
			patch, _ := objects(f.Config["patch"])
			for _, fixture := range patch {
				fixture["motionEnabled"] = false
			}
			f.Config["width"], f.Config["height"] = 0.0, 0.0
			saved, _ := json.Marshal(f.Config)
			initial := append([]byte(nil), sentPositionFrame(t, f, 1)...)
			resp, err := f.fixtureManualAction(manualRequest(f, "takeover", tc.key, "", nil), 1.01)
			if err != nil {
				t.Fatal(err)
			}
			token := resp.(map[string]any)["leaseToken"].(string)
			if !f.manual.leases[tc.key].deviceMotion {
				t.Fatal("ordinary Manual did not enter direct control")
			}
			sentPositionFrame(t, f, 1.7)
			from := int(initial[tc.slot])
			target := from + tc.change
			fake := manualRequest(f, "update", tc.key, token, map[string]any{tc.axis: target})
			if _, err = f.fixtureManualAction(fake, 1.71); err == nil {
				t.Fatal("unframed motor command accepted")
			}
			for _, notMotor := range []string{"laserRed2", "laserGreen1", "yellowStrobe", "strobe", "mode", "reset", "macro", "panelPan", "panelTilt"} {
				if _, err = f.fixtureManualAction(positionRequest(f, tc.key, token, from, map[string]any{notMotor: 170}), 1.71); err == nil {
					t.Fatal("unexpected live raw source", notMotor)
				}
			}
			cmd := positionRequest(f, tc.key, token, from, map[string]any{tc.axis: target})
			n := len(out.frames)
			if _, err = f.fixtureManualAction(cmd, 1.71); err != nil {
				t.Fatal(err)
			}
			if len(out.frames) != n || !bytes.Equal(f.frames[1], initial) {
				t.Fatal("ack itself sent a frame")
			}
			want := append([]byte(nil), initial...)
			want[tc.slot] = byte(target)
			for i := 0; i < 40; i++ {
				if got := sentPositionFrame(t, f, 1.72+float64(i)/30); !bytes.Equal(got, want) {
					t.Fatal("intermediate value or different fixture sent", i, got[:34], want[:34])
				}
			}
			after, _ := json.Marshal(f.Config)
			if !bytes.Equal(after, saved) {
				t.Fatal("sending a manual byte edited the show")
			}
		})
	}
}

func TestDirectAutoHeldKnownHeadAndProtectedOutput(t *testing.T) {
	f, _ := positionFixture(t)
	f.Config["studioAuto"], f.Config["intensity"] = true, 180.0
	// Configure routes only as data for the already installed fake writer.
	patch, _ := objects(f.Config["patch"])
	var bek map[string]any
	for _, fixture := range patch {
		fixture["motionEnabled"] = false
		if manualTarget(fixture) == headManual {
			bek = fixture
		}
	}
	f.Running = true
	baseline := sentPositionFrame(t, f, 0)
	if baseline[15] != 128 || baseline[16] != 128 {
		t.Fatal("unexpected initial frame")
	}
	cfg, _ := json.Marshal(f.Config)
	req := manualRequest(f, "auto", headManual, "", nil)
	if _, err := f.fixtureManualAction(req, .01); err != nil {
		t.Fatal(err)
	}
	lane := f.manual.autoHeads[headManual]
	if lane == nil {
		t.Fatal("Auto acknowledgement not matched")
	}
	fakeFrame := bytes.Repeat([]byte{97}, 512)
	s := showFrame{fresh: true, music: true}
	s.cue.section = "groove"
	last := 0
	swaps := 0
	for i := 1; i <= 840; i++ {
		at := float64(i) / 30
		f.lastOutputAt = at - .02 // fake route success only
		s.fresh = i < 270 || i > 420
		s.cue.studioOnset = i%15 == 0
		s.cue.studioDownbeat = i%60 == 0
		p, tv := fakeFrame[15], fakeFrame[16]
		f.renderDirectHeadAuto(bek, fakeFrame, at, &s)
		if i > 1 && (fakeFrame[15] != p || fakeFrame[16] != tv) {
			dp, dt := int(fakeFrame[15])-int(p), int(fakeFrame[16])-int(tv)
			if i-last < 90 || !s.fresh || !s.cue.studioOnset || dp < -8 || dp > 8 || dt < -8 || dt > 8 {
				t.Fatal("a fast reversal, interpolation or invalid cue reached the output", i, dp, dt)
			}
			last, swaps = i, swaps+1
		}
		for j, v := range fakeFrame {
			if j != 15 && j != 16 && v != 97 {
				t.Fatal("non-main-motor byte touched", j)
			}
		}
	}
	if swaps < 3 {
		t.Fatal("known real-auto planner doesn't advance after early cues", swaps)
	}
	f.lastOutputAt = 0
	old := append([]byte(nil), fakeFrame...)
	s.fresh = true
	s.cue.studioDownbeat, s.cue.studioOnset = true, true
	f.renderDirectHeadAuto(bek, fakeFrame, 51, &s)
	if !bytes.Equal(fakeFrame, old) {
		t.Fatal("stale output drove a motor")
	}
	after, _ := json.Marshal(f.Config)
	if !bytes.Equal(after, cfg) {
		t.Fatal("Auto mutated config")
	}
	f.Blackout() // fake writer only
	if f.manual.autoHeads[headManual] != nil || len(f.manual.heldHeads) != 0 {
		t.Fatal("stopped session retains Auto choices")
	}
}
