package dmxstudio

import "testing"

func TestKeysPlayOverAuto(t *testing.T) {
	f := showFeature(t)
	f.Running = true
	f.frames = f.Render(0)
	mix := func(now float64, channels map[string]any) error {
		request := rawRequest(f, headManual, "", channels)
		request["op"] = "mix"
		_, err := f.fixtureManualAction(request, now)
		return err
	}
	if err := mix(0, map[string]any{"17": 200., "1": 255.}); err != nil {
		t.Fatal(err)
	}
	b := f.Render(.03)[1]
	if b[bekBase+16] != 200 || b[bekBase] != 235 || len(f.manual.leases) != 0 {
		t.Fatal("key was not mixed into Auto", b[bekBase:bekBase+18])
	}
	if err := mix(.04, map[string]any{"17": nil}); err != nil {
		t.Fatal(err)
	}
	if b = f.Render(.07)[1]; b[bekBase+16] != 0 || b[bekBase] != 235 {
		t.Fatal("release touched the wrong key", b[bekBase:bekBase+18])
	}
	if err := mix(.1, map[string]any{"17": 200.}); err != nil {
		t.Fatal(err)
	}
	if b = f.Render(.1 + mixHoldSeconds)[1]; b[bekBase+16] != 0 {
		t.Fatal("a lost Studio left the strobe on")
	}
	f.frames = f.Render(3)
	if _, err := f.fixtureManualAction(manualRequest(f, "takeover", headManual, "", nil), 3); err != nil {
		t.Fatal(err)
	}
	if mix(3.1, map[string]any{"17": 200.}) == nil {
		t.Fatal("mixed into another operator's Manual")
	}
	f.Blackout()
	if f.manual.mix != nil || mix(3.2, map[string]any{"17": 200.}) == nil {
		t.Fatal("keys must not outlive the output")
	}
}
