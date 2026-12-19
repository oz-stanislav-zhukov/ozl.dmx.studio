package dmxstudio

import (
	"slices"
	"testing"
)

func TestTakeoverSetsTheFadersAtOnce(t *testing.T) {
	f := showFeature(t)
	f.Config["intensity"] = 200.
	f.frames = f.Render(0)
	if f.frames[1][2] == 0 {
		t.Fatal("the scene must be lit first")
	}
	legs := append([]byte(nil), f.frames[1][:2]...)
	request := manualRequest(f, "takeover", spiderManual, "", nil)
	request["channels"] = map[string]any{"1": "auto", "3": 0., "5": 0.}
	if _, err := f.fixtureManualAction(request, 0); err != nil {
		t.Fatal(err)
	}
	f.frames = f.Render(.02)
	m := f.manual.leases[spiderManual]
	if b := f.frames[1]; b[2] != 0 || b[4] != 0 || b[1] != legs[1] || !slices.Equal(m.following(), []int{1}) || !slices.Equal(m.rawHeld(), []int{3, 5}) {
		t.Fatal(b[:8], legs, m.following(), m.rawHeld())
	}
	request["fixture"] = manualRequest(f, "takeover", headManual, "", nil)["fixture"]
	request["channels"] = map[string]any{"99": 0.}
	if _, err := f.fixtureManualAction(request, .02); err == nil || f.manual.leases[headManual] != nil {
		t.Fatal("a refused request must not take the fixture")
	}
}
