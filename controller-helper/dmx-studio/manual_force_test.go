package dmxstudio

import "testing"

func TestOwnerCanTakeBackALostFixture(t *testing.T) {
	f := showFeature(t)
	f.Running = true
	f.frames = f.Render(0)
	take := func(now float64, force bool) (string, error) {
		request := manualRequest(f, "takeover", headManual, "", nil)
		if force {
			request["force"] = true
		}
		reply, err := f.fixtureManualAction(request, now)
		if err != nil {
			return "", err
		}
		return reply.(map[string]any)["leaseToken"].(string), nil
	}
	lost, err := take(0, false)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = f.fixtureManualAction(rawRequest(f, headManual, lost, map[string]any{"9": 77.}), .1); err != nil {
		t.Fatal(err)
	}
	if _, err = take(.2, false); err == nil {
		t.Fatal("a plain takeover must not steal")
	}
	token, err := take(.3, true)
	if err != nil || token == lost {
		t.Fatal("force must hand out a new key", err)
	}
	if b := f.Render(.33)[1]; b[bekBase+8] != 77 {
		t.Fatal("the light jumped on the way over", b[bekBase+8])
	}
	if _, err = f.fixtureManualAction(manualRequest(f, "release", headManual, lost, nil), .4); err == nil {
		t.Fatal("the old key still works")
	}
	if _, err = f.fixtureManualAction(manualRequest(f, "release", headManual, token, nil), .5); err != nil {
		t.Fatal(err)
	}
}
