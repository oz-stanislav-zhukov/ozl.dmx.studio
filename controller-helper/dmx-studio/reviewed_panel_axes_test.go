package dmxstudio

import (
	"bytes"
	"encoding/json"
	"strings"
	"testing"
)

func mockPanelEvidence() []panelEvidence {
	// Invented for a fake personality inside this test, NEVER a fixture map.
	return []panelEvidence{
		{ID: "MOCK-X", Hardware: "in-memory A", Personality: "18CH:absolute-position", Source: "fixture test", Axis: "panelPan", Min: 70, Max: 99, Park: 80, Poses: []int{91, 74}, Hold: 3.25},
		{ID: "MOCK-Y", Hardware: "in-memory B", Personality: "18CH:absolute-position", Source: "fixture test", Axis: "panelTilt", Min: 170, Max: 196, Park: 180, Poses: []int{191, 174}, Hold: 4.25},
	}
}
func mockPanelOpt(x, y string) string {
	b, _ := json.Marshal(map[string]any{"version": 1, "axes": []panelOpt{
		{1, 16, "panelPan", "MOCK-X", x}, {1, 16, "panelTilt", "MOCK-Y", y},
	}})
	return string(b)
}
func examplePanelRequest(f *Feature, tok, axis, mode string, from int, target *int) map[string]any {
	r := manualRequest(f, "update", headManual, tok, nil)
	delete(r, "values")
	m := map[string]any{"axis": axis, "from": from, "mode": mode}
	if target != nil {
		m["target"] = *target
	}
	r["panelPosition"] = m
	return r
}
func TestReviewedPanelProofAndLocalOptIn(t *testing.T) {
	if len(reviewedPanelMaps) != 0 {
		t.Fatal("real calibration added: replace explicit no-evidence assertion after source review")
	}
	data := mockPanelOpt("manual", "music")
	if got := loadPanelLanes(strings.NewReader(data), nil); len(got) != 0 {
		t.Fatal("unreviewed file conferred trust")
	}
	proofs := mockPanelEvidence()
	for _, x := range []string{strings.Replace(data, "panelPan", "laserGreen1", 1), strings.Replace(data, "panelPan", "018", 1),
		strings.Replace(data, "panelPan", "panelTilt", 1), strings.Replace(data, "MOCK-X", "unknown", 1),
		strings.Replace(data, "manual", "auto", 1), strings.Replace(data, "\"mode\":", "\"channel\":28,\"mode\":", 1),
		data + " {}"} {
		if got := loadPanelLanes(strings.NewReader(x), proofs); len(got) != 0 {
			t.Fatal("invalid local record accepted", x)
		}
	}
	proofs[0].Personality = "continuous-rotation"
	if got := loadPanelLanes(strings.NewReader(data), proofs); len(got) != 0 {
		t.Fatal("speed channel treated as position")
	}
}
func TestReviewedPanelIndependentManualAndForbiddenChannels(t *testing.T) {
	f, _ := positionFixture(t)
	f.panels = loadPanelLanes(strings.NewReader(mockPanelOpt("manual", "manual")), mockPanelEvidence())
	first := append([]byte(nil), sentPositionFrame(t, f, 1)...)
	if first[19] != 80 || first[20] != 180 {
		t.Fatalf("mock explicit approved start %v", first[19:21])
	}
	token := takePosition(t, f, headManual, 1.01)
	sentPositionFrame(t, f, 5.6)
	dst := 96
	for _, field := range []string{"018", "019", "023", "028", "029", "030", "031", "032", "033", "laserRed1", "laserGreen1", "yellowStrobe", "strobe", "zero", "mode", "pan"} {
		r := examplePanelRequest(f, token, field, "manual", 80, &dst)
		if _, e := f.fixtureManualAction(r, 5.62); e == nil {
			t.Fatal("forbidden", field)
		}
	}
	bogus := examplePanelRequest(f, token, "panelPan", "manual", 80, &dst)
	bogus["values"] = map[string]any{"laserGreen2": 255.0}
	if _, e := f.fixtureManualAction(bogus, 5.62); e == nil {
		t.Fatal("mixed request")
	}
	for _, bad := range []int{69, 100, 146, 255} {
		if _, e := f.fixtureManualAction(examplePanelRequest(f, token, "panelPan", "manual", 80, &bad), 5.62); e == nil {
			t.Fatal("outside proof", bad)
		}
	}
	if _, e := f.fixtureManualAction(examplePanelRequest(f, token, "panelPan", "manual", 80, &dst), 5.62); e != nil {
		t.Fatal(e)
	}
	expect := append([]byte(nil), first...)
	expect[19] = byte(dst)
	for i := 0; i < 90; i++ {
		out := sentPositionFrame(t, f, 5.63+float64(i)/30)
		if !bytes.Equal(out, expect) {
			t.Fatalf("unexpected ramp, peer disturbance or optical byte frame %d: %v ; %v", i, out[:34], expect[:34])
		}
	}
	stale := examplePanelRequest(f, token, "panelTilt", "manual", 180, nil)
	stale["panelPosition"].(map[string]any)["target"] = 183
	if _, e := f.fixtureManualAction(stale, 9.2); e == nil {
		t.Fatal("stale frame")
	}
}
func TestReviewedPanelMusicWaitsForPhrasesAndHoldsWithoutAudio(t *testing.T) {
	f, _ := positionFixture(t)
	f.panels = loadPanelLanes(strings.NewReader(mockPanelOpt("manual", "music")), mockPanelEvidence())
	patch, _ := objects(f.Config["patch"])
	var fx map[string]any
	for _, v := range patch {
		if manualTarget(v) == headManual {
			fx = v
		}
	}
	if fx == nil {
		t.Fatal("no test fixture")
	}
	bytes512 := bytes.Repeat([]byte{33}, 512)
	s := showFrame{fresh: true, music: true}
	s.cue.section = "groove"
	lastY := 180
	changes := 0
	lastChange := 0
	for tick := 0; tick < 900; tick++ {
		now := float64(tick) / 30
		s.fresh = tick < 400 || tick > 540
		s.cue.studioOnset = tick%15 == 0
		s.cue.studioDownbeat = tick%60 == 0
		f.renderPanelLanes(fx, bytes512, now, &s)
		y := int(bytes512[20])
		if y != lastY {
			if !s.fresh || !s.cue.studioDownbeat || tick-lastChange < 127 || (y != 191 && y != 174) {
				t.Fatal("spurious step", tick, y)
			}
			changes++
			lastChange = tick
			lastY = y
		}
		for i, v := range bytes512 {
			if i == 19 {
				if v != 80 {
					t.Fatal("sibling drift")
				}
				continue
			}
			if i != 20 && v != 33 {
				t.Fatal("optical or unrelated slot changed", i)
			}
		}
	}
	if changes < 2 {
		t.Fatal("never follows later cues", changes)
	}
}
func TestReviewedPanelRealProfileNotWritable(t *testing.T) {
	f, _ := positionFixture(t)
	sentPositionFrame(t, f, 1)
	token := takePosition(t, f, headManual, 1.01)
	val := 146
	for _, field := range panelNames {
		if _, e := f.fixtureManualAction(examplePanelRequest(f, token, field, "manual", 128, &val), 1.04); e == nil {
			t.Fatal("actual unverified unit accepted a panel target")
		}
	}
	fake := loadPanelLanes(strings.NewReader(mockPanelOpt("manual", "manual")), mockPanelEvidence())
	f.panels = fake
	patch, _ := objects(f.Config["patch"])
	for _, v := range patch {
		if manualTarget(v) == headManual {
			v["motionEnabled"] = false
			if l, _ := f.panelLaneFor(v, 0); l != nil {
				t.Fatal("motion opt-out ignored")
			}
			v["motionEnabled"] = true
			f.customProfiles[panelProfile][4].Source = "laserGreen1"
			if l, _ := f.panelLaneFor(v, 0); l != nil {
				t.Fatal("wrong layout exposed")
			}
		}
	}
}
