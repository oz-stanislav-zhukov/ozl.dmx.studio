package dmxstudio

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func bindingRow(key manualFixture, field, source string) map[string]any {
	return map[string]any{
		"fixture": map[string]any{"universe": key.Universe, "address": key.Address, "profile": key.Profile},
		"field": field, "source": source,
	}
}

func TestManualChannelAudioShowPersistsWithoutLease(t *testing.T) {
	f := showFeature(t)
	binding := []any{bindingRow(headManual, "red", "bass")}
	config := map[string]any{manualChannelAudioKey: binding}
	if _, err := f.Action(map[string]any{"action": "configure", "config": config, "manualChannelAudioBefore": []any{}}); err != nil {
		t.Fatal(err)
	}
	f.frames = f.Render(0)
	manualCapture(t, f, headManual)
	// A show-only save cannot start output or persist this captured lease.
	if _, err := f.Action(map[string]any{"action": "configure", "config": map[string]any{"bpm": 137}}); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(filepath.Join(f.state, "show.json"))
	if err != nil {
		t.Fatal(err)
	}
	var persisted map[string]any
	if err := json.Unmarshal(data, &persisted); err != nil {
		t.Fatal(err)
	}
	if _, present := persisted["leaseToken"]; present {
		t.Fatal("lease persisted in Show")
	}
	reopened, err := NewFeature(f.state)
	if err != nil {
		t.Fatal(err)
	}
	if reopened.Running || len(reopened.manual.leases) != 0 || reopened.manualAudioSources(headManual)["red"] != "bass" {
		t.Fatal("reopening lost the binding or restored active ownership / output")
	}
	if _, err := reopened.Action(map[string]any{"action": "configure", "config": map[string]any{manualChannelAudioKey: []any{}},
		"manualChannelAudioBefore": []any{}}); err == nil {
		t.Fatal("stale editor overwrote freshly stored sources")
	}
	for _, bad := range []any{
		[]any{bindingRow(headManual, "laserRed1", "bass")},
		[]any{bindingRow(headManual, "red", "pan")},
		[]any{bindingRow(headManual, "red", "bass"), bindingRow(headManual, "red", "mid")},
	} {
		if _, err := reopened.Validated(map[string]any{manualChannelAudioKey: bad}); err == nil {
			t.Fatalf("unsafe/ambiguous binding accepted: %v", bad)
		}
	}
	patch, _ := objects(reopened.Config["patch"])
	c, err := reopened.Validated(map[string]any{"patch": []any{patch[0]}})
	if err != nil || len(c[manualChannelAudioKey].([]manualAudioBinding)) != 0 {
		t.Fatalf("stale fixture binding was not pruned on a patch edit: %v", err)
	}
}

func TestManualChannelAudioTracksOnlyBoundLiveByteAndFallsBack(t *testing.T) {
	f := showFeature(t)
	f.Config["musicMode"], f.Config["effect"], f.Config["showStyle"] = "off", "Static", "manual"
	f.Config["intensity"], f.Config["red"], f.Config["green"] = 180., 110., 98.
	if _, err := f.Action(map[string]any{"action": "configure", "config": map[string]any{
		manualChannelAudioKey: []any{bindingRow(headManual, "red", "bass")},
	}}); err != nil {
		t.Fatal(err)
	}
	f.frames = f.Render(0)
	original := append([]byte(nil), f.frames[1]...)
	spec, _ := f.fixtureManualSpec(map[string]any{"universe": 1, "address": 16, "profile": headManual.Profile})
	audio := audioSnapshot{Enabled: true, Available: true, State: "listening", Level: .8, Bass: .4, Mid: .3, High: .7}
	f.audio.publish(audio, time.Now(), f.audio.generation)
	f.Running = true // In-memory state only; no route or output loop is started.
	f.frames = f.Render(.01)
	if f.frames[1][23] != original[23] || f.manualAudioStatus(spec, "music", true)["red"].Phase != "stored" {
		t.Fatal("stored binding took control in Auto")
	}
	ack, err := f.fixtureManualAction(manualRequest(f, "takeover", headManual, "", nil), .02)
	if err != nil {
		t.Fatal(err)
	}
	token := ack.(map[string]any)["leaseToken"].(string)
	if _, err := f.fixtureManualAction(manualRequest(f, "update", headManual, token,
		map[string]any{"red": 5, "green": 11}), .03); err == nil {
		t.Fatal("bound byte accepted a direct manual override")
	}
	if _, err := f.fixtureManualAction(manualRequest(f, "update", headManual, token,
		map[string]any{"green": 27}), .04); err != nil {
		t.Fatal(err)
	}
	for i := 2; i <= 36; i++ {
		f.frames = f.Render(float64(i) / 30)
	}
	if f.frames[1][23] != 44 || f.frames[1][24] != 27 || f.frames[1][2] != original[2] ||
		f.manualAudioStatus(spec, "manual", true)["red"].Phase != "tracking" {
		t.Fatalf("red did not follow only its Bass source: %v", f.frames[1][20:33])
	}
	f.audio.publish(audio, time.Now().Add(-time.Second), f.audio.generation)
	for i := 37; i <= 80; i++ {
		f.frames = f.Render(float64(i) / 30)
	}
	if f.frames[1][23] != original[23] || f.frames[1][24] != 27 || f.manualAudioStatus(spec, "manual", true)["red"].Phase != "waiting" {
		t.Fatal("stale audio did not fall back to the retained hand value")
	}
	f.Blackout()
	if f.Running || len(f.manual.leases) != 0 || f.manualAudioSources(headManual)["red"] != "bass" {
		t.Fatal("blackout must clear active ownership but preserve Show bindings")
	}
}
