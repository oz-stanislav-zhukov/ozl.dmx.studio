package dmxstudio

import (
	"bytes"
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"reflect"
	"sync"
	"testing"

	"github.com/Cd1s/EngineX-OS/docs/mods/src/modkit"
)

type stageNoOutput struct{}

func (stageNoOutput) send([]byte) error { panic("fixture position attempted DMX output") }
func (stageNoOutput) close()            { panic("fixture position attempted route reassignment") }

func newStagePositionFeature(t *testing.T) *Feature {
	t.Helper()
	f, err := NewFeature(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	_, err = f.Action(map[string]any{"action": "configure", "config": map[string]any{
		"unknownSetting": map[string]any{"future": "preserve"},
		"patch": []any{
			map[string]any{"profile": "LED Par", "universe": 1, "address": 1, "x": .2, "y": .3, "name": "Spider", "unknownFixture": "preserve"},
			map[string]any{"profile": "LED Bar", "universe": 1, "address": 16, "x": .7, "y": .8, "name": "BEKBOES", "motionEnabled": false},
		},
	}})
	if err != nil {
		t.Fatal(err)
	}
	return f
}

func stagePositionRequest(f *Feature, address int, profile string, before, after fixturePosition) map[string]any {
	return map[string]any{
		"action": "fixture-position", "patchRevision": f.manual.revision,
		"fixture":  map[string]any{"universe": 1, "address": address, "profile": profile},
		"from":     map[string]any{"x": before.X, "y": before.Y},
		"position": map[string]any{"x": after.X, "y": after.Y},
	}
}

func cloneStageMap(t *testing.T, raw any) []byte {
	t.Helper()
	data, err := json.Marshal(raw)
	if err != nil {
		t.Fatal(err)
	}
	return data
}

func TestFixturePositionWritesOnlyXYInRuntimeAndExistingShow(t *testing.T) {
	f := newStagePositionFeature(t)
	path := filepath.Join(f.state, "show.json")
	disk, err := readPositionShow(path)
	if err != nil {
		t.Fatal(err)
	}
	// Follow can change only in memory, independently of the persisted show.
	if _, err = f.Action(map[string]any{"action": "follow", "enabled": false}); err != nil {
		t.Fatal(err)
	}
	f.Routes = []route{{output: map[string]any{"protocol": "not hardware", "universe": 1}, adapter: stageNoOutput{}}}
	f.frames = map[int][]byte{1: {0, 39, 255}}
	f.sequence = 19
	f.FlashUntil = 3
	f.lastOutputSignature = "no change"
	f.manual.ready = f.manual.revision
	f.manual.leases = map[manualFixture]*fixtureManualLease{{1, 1, "LED Par"}: {token: "keep existing preview"}}
	runtimeBefore := cloneStageMap(t, f.Config)
	statusBefore, _ := f.Status()
	oldLayout := f.fixturePositionRevisionLocked()
	oldPatch := f.manual.revision

	next := fixturePosition{1, 0}
	raw, err := f.Action(stagePositionRequest(f, 16, "LED Bar", fixturePosition{.7, .8}, next))
	if err != nil {
		t.Fatal(err)
	}
	ack := raw.(map[string]any)
	if ack["applied"] != true || ack["patchRevision"] != oldPatch ||
		ack["fixture"] != (manualFixture{1, 16, "LED Bar"}) || ack["position"] != next {
		t.Fatalf("invalid ACK: %+v", ack)
	}
	if f.manual.revision != oldPatch || f.manual.ready != oldPatch || len(f.manual.leases) != 1 || f.fixturePositionRevisionLocked() == oldLayout {
		t.Fatal("assignment/preview changed or layout revision did not advance")
	}
	if f.Running || f.sequence != 19 || f.FlashUntil != 3 || f.lastOutputSignature != "no change" ||
		!reflect.DeepEqual(f.frames, map[int][]byte{1: {0, 39, 255}}) {
		t.Fatal("move unexpectedly changed output engine, frame or Flash")
	}
	beforeSnapshot := statusBefore.(map[string]any)["config"].(map[string]any)["patch"].([]any)
	if row := beforeSnapshot[1].(map[string]any); row["x"] != .7 || row["y"] != .8 {
		t.Fatal("pre-move status snapshot was mutated by the write")
	}
	want, _ := modkit.Decode(runtimeBefore)
	wantRow := want["patch"].([]any)[1].(map[string]any)
	wantRow["x"], wantRow["y"] = 1, 0
	if !bytes.Equal(cloneStageMap(t, want), cloneStageMap(t, f.Config)) {
		t.Fatal("runtime fields other than the two coordinates changed")
	}
	diskRow := disk["patch"].([]any)[1].(map[string]any)
	diskRow["x"], diskRow["y"] = 1, 0
	saved, err := readPositionShow(path)
	if err != nil || !bytes.Equal(cloneStageMap(t, disk), cloneStageMap(t, saved)) {
		t.Fatalf("unexpected disk fields changed or load failed: %v", err)
	}
	reopened, err := NewFeature(f.state)
	if err != nil {
		t.Fatal(err)
	}
	rows, _ := objects(reopened.Config["patch"])
	position, _ := validatedFixturePosition(rows[1]["x"], rows[1]["y"])
	if position != next || reopened.Config["followDeck"] != true || f.Config["followDeck"] != false {
		t.Fatal("layout did not survive reopen or memorialized runtime-only follow mode")
	}
}

func TestFixturePositionRejectsBadStaleRunningAndUnpersistedMoves(t *testing.T) {
	f := newStagePositionFeature(t)
	show := filepath.Join(f.state, "show.json")
	beforeBytes, _ := os.ReadFile(show)
	want := stagePositionRequest(f, 1, "LED Par", fixturePosition{.2, .3}, fixturePosition{.45, .6})
	for name, change := range map[string]func(map[string]any){
		"stale identity revision": func(r map[string]any) { r["patchRevision"] = "old" },
		"stale coordinates":       func(r map[string]any) { r["from"] = map[string]any{"x": .21, "y": .3} },
		"not exact profile":       func(r map[string]any) { r["fixture"].(map[string]any)["profile"] = "LED Bar" },
		"bad address":             func(r map[string]any) { r["fixture"].(map[string]any)["address"] = 512 },
		"arbitrary fields":        func(r map[string]any) { r["start"] = true },
		"extra coordinates":       func(r map[string]any) { r["position"].(map[string]any)["address"] = 23 },
		"string":                  func(r map[string]any) { r["position"].(map[string]any)["x"] = "0.7" },
		"bool":                    func(r map[string]any) { r["position"].(map[string]any)["x"] = true },
		"outside":                 func(r map[string]any) { r["position"].(map[string]any)["y"] = 1.01 },
		"not finite":              func(r map[string]any) { r["position"].(map[string]any)["x"] = math.NaN() },
	} {
		t.Run(name, func(t *testing.T) {
			req := stagePositionRequest(f, 1, "LED Par", fixturePosition{.2, .3}, fixturePosition{.45, .6})
			change(req)
			if _, err := f.Action(req); err == nil {
				t.Fatal("accepted unsafe or stale move")
			}
		})
	}
	f.Running = true // no render loop or actual device
	if _, err := f.Action(want); err == nil {
		t.Fatal("accepted while output is running")
	}
	f.Running = false
	afterBytes, _ := os.ReadFile(show)
	if !bytes.Equal(beforeBytes, afterBytes) {
		t.Fatal("rejected write changed the file")
	}
	// An external/outdated disk patch must not be overwritten by the UI.
	onDisk, _ := readPositionShow(show)
	diskRow := onDisk["patch"].([]any)[0].(map[string]any)
	diskRow["x"] = .22
	if err := modkit.SaveJSON(show, onDisk); err != nil {
		t.Fatal(err)
	}
	seq := f.positionSequence
	if _, err := f.Action(want); err == nil || f.positionSequence != seq ||
		f.Config["patch"].([]any)[0].(map[string]any)["x"] != .2 {
		t.Fatal("published a stale/unpersisted edit")
	}
}

func TestFixturePositionCASAndConcurrentOrdinaryApply(t *testing.T) {
	f := newStagePositionFeature(t)
	old := f.fixturePositionRevisionLocked()
	first := stagePositionRequest(f, 1, "LED Par", fixturePosition{.2, .3}, fixturePosition{.4, .4})
	second := stagePositionRequest(f, 1, "LED Par", fixturePosition{.2, .3}, fixturePosition{.8, .8})
	var wg sync.WaitGroup
	errs := make(chan error, 2)
	for _, request := range []map[string]any{first, second} {
		wg.Add(1)
		go func(req map[string]any) {
			defer wg.Done()
			_, err := f.Action(req)
			errs <- err
		}(request)
	}
	wg.Wait()
	close(errs)
	success := 0
	for err := range errs {
		if err == nil {
			success++
		}
	}
	if success != 1 {
		t.Fatalf("CAS accepted %d out of two simultaneous edits", success)
	}
	if _, err := f.Action(map[string]any{"action": "configure", "fixturePositionRevision": old,
		"config": map[string]any{"patch": []any{}, "intensity": 100}}); err == nil {
		t.Fatal("a simultaneous full Apply could revert the layout")
	}
	preserved := cloneStageMap(t, f.Config["patch"])
	if _, err := f.Action(map[string]any{"action": "configure", "config": map[string]any{"intensity": 44}}); err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(preserved, cloneStageMap(t, f.Config["patch"])) {
		t.Fatal("unrelated Apply changed geometry")
	}
	latest := f.fixturePositionRevisionLocked()
	if _, err := f.Action(map[string]any{"action": "configure", "fixturePositionRevision": latest,
		"config": map[string]any{"patch": f.Config["patch"]}}); err != nil {
		t.Fatalf("current guarded Apply rejected: %v", err)
	}
}
