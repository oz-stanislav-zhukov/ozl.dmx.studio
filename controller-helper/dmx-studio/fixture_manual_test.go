package dmxstudio

import (
	"bytes"
	"encoding/json"
	"strings"
	"testing"
)

var headManual = manualFixture{1, 16, "BEKBOES DW-8BLL 18CH"}
var spiderManual = manualFixture{1, 1, "LED Mini Spider 15CH Show"}

func manualRequest(f *Feature, op string, key manualFixture, token string, values map[string]any) map[string]any {
	request := map[string]any{
		"action": "fixture-manual", "op": op, "patchRevision": f.manual.revision,
		"fixture": map[string]any{"universe": key.Universe, "address": key.Address, "profile": key.Profile},
	}
	if token != "" {
		request["leaseToken"] = token
	}
	if op == "update" {
		request["values"] = values
	}
	return request
}

func manualCapture(t *testing.T, f *Feature, key manualFixture) map[string]any {
	t.Helper()
	result, err := f.Action(manualRequest(f, "takeover", key, "", nil))
	if err != nil {
		t.Fatal(err)
	}
	return result.(map[string]any)
}

func TestFixtureManualAppliedWireAndHoldDoesNotForceOutput(t *testing.T) {
	f := scoredFeature(t)
	f.Config["effect"], f.Config["musicMode"] = "Static", "off"
	request := manualRequest(f, "takeover", headManual, "", nil)
	if _, err := f.Action(request); err == nil {
		t.Fatal("took control before reading the current frame")
	}
	f.frames = f.Render(0)
	captured := f.frames[1]
	a := manualCapture(t, f, headManual)
	token, _ := a["leaseToken"].(string)
	owner, _ := a["leaseOwnerId"].(string)
	if len(token) != 32 || len(owner) != 32 || token == owner || a["leaseMs"] != 20000 || a["mode"] != "manual" || a["patchRevision"] == "" {
		t.Fatalf("wrong capture reply: %v", a)
	}
	if f.Running || len(f.Routes) != 0 {
		t.Fatal("capturing started output")
	}
	if _, err := f.Action(request); err == nil {
		t.Fatal("a second operator stole the existing lease")
	}
	if _, err := f.Action(manualRequest(f, "release", headManual, strings.Repeat("f", 32), nil)); err == nil {
		t.Fatal("a different operator released the lease")
	}
	frame := f.Render(.05)[1]
	if !bytes.Equal(captured, frame) {
		t.Fatal("takeover changed steady output rather than capturing its values")
	}
	status, err := f.Status()
	if err != nil {
		t.Fatal(err)
	}
	wire, _ := json.Marshal(status)
	if bytes.Contains(wire, []byte(token)) || !bytes.Contains(wire, []byte(owner)) || !bytes.Contains(wire, []byte(`"fixtureManual":1`)) {
		t.Fatal("missing public owner/capability, or secret leaked")
	}
	response, err := f.Action(manualRequest(f, "update", headManual, token, map[string]any{"intensity": 90, "red": 158, "green": 0, "blue": 0, "white": 0}))
	if err != nil || response.(map[string]any)["leaseToken"] != nil || response.(map[string]any)["leaseOwnerId"] != owner {
		t.Fatalf("update ack was not scoped: %v %v", response, err)
	}
	for i := 2; i <= 58; i++ {
		f.frames = f.Render(float64(i) / frameRate)
	}
	frame = f.frames[1]
	if !bytes.Equal(frame[:15], captured[:15]) || frame[21] != 90 || !bytes.Equal(frame[23:27], []byte{158, 0, 0, 0}) {
		t.Fatalf("target fixture did not change independently: %v", frame[:33])
	}
	for _, off := range bekProtected {
		if frame[bekBase+off] != 0 {
			t.Fatalf("manual affected protected channel %d", bekBase+off+1)
		}
	}
	// Keep a lease even while ordinary draft changes are applied to other lanes.
	initialEpoch := f.manual.revision
	if _, err := f.Action(map[string]any{"action": "configure", "config": map[string]any{"bpm": 146.0}}); err != nil {
		t.Fatal(err)
	}
	if f.manual.revision != initialEpoch || f.manual.leases[headManual] == nil {
		t.Fatal("an unrelated Apply invalidated the lease")
	}
}

func TestFixtureManualRejectsUnsafeOrUnsupportedChangesAtomically(t *testing.T) {
	f := scoredFeature(t)
	patch, _ := objects(f.Config["patch"])
	patch[1]["motionEnabled"] = false
	f.frames = f.Render(0)
	token := manualCapture(t, f, headManual)["leaseToken"].(string)
	m := f.manual.leases[headManual]
	for _, invalid := range []map[string]any{
		{"red": 10, "yellowStrobe": 90}, {"red": 10, "strobe": 255},
		{"laserRed1": 255}, {"smoke": 250}, {"macro": 90}, {"pan": 100}, {"panelTilt": 130},
		{"red": "124"}, {"red": true}, {"red": 12.25}, {"intensity": 201},
	} {
		oldRed, oldDeadline := m.target["red"], m.until
		if _, err := f.Action(manualRequest(f, "update", headManual, token, invalid)); err == nil {
			t.Fatalf("unsafe request accepted: %v", invalid)
		}
		if m.target["red"] != oldRed || m.until != oldDeadline {
			t.Fatalf("partial invalid request changed approved values/lease: %v", invalid)
		}
	}
	if _, err := f.Action(manualRequest(f, "takeover", manualFixture{1, 1, headManual.Profile}, "", nil)); err == nil {
		t.Fatal("wrong profile/address pair used")
	}
	bad := f.customProfiles[spiderManual.Profile]
	bad[3].Source = "white" // same name, wrong physical layout
	if _, err := f.Action(manualRequest(f, "takeover", spiderManual, "", nil)); err == nil {
		t.Fatal("accepted a known name with an unsafe channel map")
	}
}

func TestFixtureManualPatchEpochAndBlackoutClearLeases(t *testing.T) {
	f := scoredFeature(t)
	f.frames = f.Render(0)
	token := manualCapture(t, f, spiderManual)["leaseToken"].(string)
	staleRevision := f.manual.revision
	newPatch, _ := objects(f.Config["patch"])
	newPatch[0] = map[string]any{"profile": spiderManual.Profile, "address": 1, "universe": 1, "x": .33, "y": .52}
	if _, err := f.Action(map[string]any{"action": "configure", "config": map[string]any{"patch": []any{newPatch[0], newPatch[1]}}}); err != nil {
		t.Fatal(err)
	}
	if staleRevision == f.manual.revision || len(f.manual.leases) != 0 || f.manual.ready != "" {
		t.Fatal("patch Apply retained the revision/lease on old frames")
	}
	stale := manualRequest(f, "update", spiderManual, token, map[string]any{})
	stale["patchRevision"] = staleRevision
	if _, err := f.Action(stale); err == nil {
		t.Fatal("stale browser kept control after a patch edit")
	}
	f.frames = f.Render(.10)
	manualCapture(t, f, spiderManual)
	f.lastOutputSignature = patchSignature(newPatch)
	f.lastOutputFrames = f.frames
	captured := &capturedOutput{}
	f.Routes = []route{{output: map[string]any{"universe": 1.0, "protocol": "ftdi"}, adapter: captured}}
	f.Running = true
	f.Blackout()
	if f.Running || len(f.manual.leases) != 0 || !captured.closed || len(captured.frames) != 3 {
		t.Fatal("blackout failed to terminate fixture ownership")
	}
	for _, frame := range captured.frames {
		if framesLight(frame) {
			t.Fatal("blackout leaked a manual light/effect")
		}
	}
}

func TestFixtureManualIndependentSpiderLEDAndMaster(t *testing.T) {
	f := showFeature(t)
	f.Config["musicMode"], f.Config["effect"], f.Config["intensity"] = "off", "Static", 200.
	f.frames = f.Render(0)
	before := append([]byte(nil), f.frames[1]...)
	captured, err := f.fixtureManualAction(manualRequest(f, "takeover", spiderManual, "", nil), 0)
	if err != nil {
		t.Fatal(err)
	}
	token := captured.(map[string]any)["leaseToken"].(string)
	if f.fixtureManualStatus(0)["isolatedLightBytes"] != true {
		t.Fatal("missing independent-byte capability")
	}
	if _, err := f.fixtureManualAction(manualRequest(f, "update", spiderManual, token,
		map[string]any{"intensity": 82, "led1": 55}), .01); err != nil {
		t.Fatal(err)
	}
	for _, bad := range []string{"led9", "red", "yellowStrobe", "panFine", "6"} {
		if _, err := f.fixtureManualAction(manualRequest(f, "update", spiderManual, token,
			map[string]any{bad: 100}), .02); err == nil {
			t.Fatalf("accepted %s as an independent light byte", bad)
		}
	}
	for i := 1; i <= 40; i++ {
		f.frames = f.Render(float64(i) / 30)
	}
	got := f.frames[1]
	if got[2] != 82 || got[4] != 55 || !bytes.Equal(got[5:12], before[5:12]) {
		t.Fatalf("master or LED1 edit touched another LED: before %v after %v", before[2:12], got[2:12])
	}
	if !bytes.Equal(got[15:33], before[15:33]) {
		t.Fatalf("adjacent automatic fixture changed: before %v after %v", before[15:33], got[15:33])
	}
	for _, off := range []int{3, 12, 13, 14} {
		if got[off] != 0 {
			t.Fatalf("held fixture emitted protected slot %d: %d", off+1, got[off])
		}
	}
	f.Blackout()
	if f.Running || len(f.manual.leases) != 0 {
		t.Fatal("blackout retained ownership")
	}
}

func TestFixtureManualReleaseAndExpiryBlendWithoutCancellingOtherLease(t *testing.T) {
	f := showFeature(t)
	f.Config["musicMode"], f.Config["effect"], f.Config["intensity"] = "off", "Static", 200.
	f.frames = f.Render(0)
	capture := func(key manualFixture) string {
		reply, err := f.fixtureManualAction(manualRequest(f, "takeover", key, "", nil), 0)
		if err != nil {
			t.Fatal(err)
		}
		return reply.(map[string]any)["leaseToken"].(string)
	}
	a, b := capture(headManual), capture(spiderManual)
	update := func(key manualFixture, token string, values map[string]any, now float64) {
		t.Helper()
		if _, err := f.fixtureManualAction(manualRequest(f, "update", key, token, values), now); err != nil {
			t.Fatal(err)
		}
	}
	update(headManual, a, map[string]any{"intensity": 45, "pan": 170}, .01)
	update(spiderManual, b, map[string]any{"intensity": 82}, .01)
	pan := int(f.frames[1][15])
	for i := 1; i <= 150; i++ {
		f.frames = f.Render(float64(i) / frameRate)
		next := int(f.frames[1][15])
		if next < pan || next-pan > 1 || next > 235 {
			t.Fatalf("axis not safely slewed: %d -> %d", pan, next)
		}
		pan = next
	}
	if pan != 170 || f.frames[1][21] != 45 || f.frames[1][2] != 82 {
		t.Fatalf("separate overrides not applied: pan %d, BEK %d, Spider %d", pan, f.frames[1][21], f.frames[1][2])
	}
	reply, err := f.fixtureManualAction(manualRequest(f, "release", headManual, a, nil), 5.0)
	if err != nil || reply.(map[string]any)["mode"] != "music" {
		t.Fatalf("release not acknowledged: %v %v", reply, err)
	}
	f.frames = f.Render(5)
	if f.frames[1][21] != 45 || f.frames[1][15] != 170 {
		t.Fatal("release jumped light or axis")
	}
	last := 170
	for i := 151; i <= 280; i++ {
		f.frames = f.Render(float64(i) / frameRate)
		p := int(f.frames[1][15])
		if p < last-1 || p > 170 || f.frames[1][2] != 82 {
			t.Fatalf("unsafe release or changed other fixture at frame %d", i)
		}
		last = p
	}
	if f.manual.leases[headManual] != nil || f.frames[1][21] != 200 || f.frames[1][15] != 128 {
		t.Fatalf("release did not settle back to auto: pan %d intensity %d", f.frames[1][15], f.frames[1][21])
	}
	update(spiderManual, b, map[string]any{}, 9.4)
	if _, err := f.fixtureManualAction(manualRequest(f, "update", spiderManual, b, map[string]any{"intensity": 10}), 29.5); err == nil {
		t.Fatal("expired lease accepted a write")
	}
	for i := 886; i <= 922; i++ {
		f.frames = f.Render(float64(i) / frameRate)
	}
	if f.manual.leases[spiderManual] != nil || f.frames[1][2] != 200 || f.Running {
		t.Fatal("expiration did not return to the automatic preview")
	}
}

func framesLight(frame []byte) bool {
	for index, value := range frame {
		if index != 0 && index != 1 && index != 15 && index != 16 && index != 19 && index != 20 && value != 0 {
			return true
		}
	}
	return false
}
