package dmxstudio

import "testing"

// Separate real-mode evidence covers Spider positions. Exercise 4 minutes of
// simulated music events in an in-memory renderer; no scene starts or network.
func TestDirectAutoSpiderAccumulatesHeldPoses(t *testing.T) {
	f, _ := positionFixture(t)
	f.Config["studioAuto"] = true
	frame := sentPositionFrame(t, f, 0)
	p, t0 := int(frame[0]), int(frame[1])
	if _, err := f.fixtureManualAction(manualRequest(f, "auto", spiderManual, "", nil), .01); err != nil {
		t.Fatal(err)
	}
	var fx map[string]any
	for _, item := range mustDirectPatch(f) {
		if manualTarget(item) == spiderManual {
			fx = item
		}
	}
	if fx == nil {
		t.Fatal("missing test fixture")
	}
	lastP, lastT, lastChange := p, t0, 0
	limits := [4]int{p, p, t0, t0}
	show := showFrame{fresh: true, music: true}
	show.cue.section = "groove"
	for tick := 1; tick < 7200; tick++ {
		now := float64(tick) / 30
		f.lastOutputAt = now - .01
		show.cue.studioOnset = tick%15 == 0
		show.cue.studioDownbeat = tick%60 == 0
		f.renderDirectHeadAuto(fx, frame, now, &show)
		i, j := int(frame[0]), int(frame[1])
		if i != lastP || j != lastT {
			if tick-lastChange < 90 || !show.cue.studioOnset ||
				i-lastP > 8 || lastP-i > 8 || j-lastT > 8 || lastT-j > 8 {
				t.Fatal("pose not held or exceeded per-target delta", tick, i, j)
			}
			lastP, lastT, lastChange = i, j, tick
		}
		limits = [4]int{min(limits[0], i), max(limits[1], i), min(limits[2], j), max(limits[3], j)}
	}
	if limits != [4]int{98, 158, 98, 158} {
		t.Fatal("adjacent targets cancelled reaching either full pose", limits)
	}
	t.Logf("Spider endpoints %v, per-command delta <= 8, dwell >= 3s", limits)
}

func mustDirectPatch(f *Feature) []map[string]any { p, _ := objects(f.Config["patch"]); return p }
