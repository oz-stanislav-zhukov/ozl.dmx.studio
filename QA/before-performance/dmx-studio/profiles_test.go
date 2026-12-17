package dmxstudio

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func spiderDefinition(t *testing.T) map[string]any {
	t.Helper()
	data, err := os.ReadFile("../../profiles/mini-spider-15ch.json")
	if err != nil {
		t.Fatal(err)
	}
	var def map[string]any
	if err := json.Unmarshal(data, &def); err != nil {
		t.Fatal(err)
	}
	return def
}

func spiderConfig(t *testing.T, f *Feature) map[string]any {
	t.Helper()
	return map[string]any{
		"customProfiles": map[string]any{"LED Mini Spider 15CH": spiderDefinition(t)},
		"outputs":        []any{map[string]any{"protocol": "ftdi", "universe": 1.0, "device": "/dev/ttyUSB0"}},
		"patch":          []any{map[string]any{"profile": "LED Mini Spider 15CH", "universe": 1.0, "address": 1.0}},
		"effect":         "Static", "intensity": 64.0, "pan": 32768.0, "tilt": 16384.0,
	}
}

func TestSpiderRenderAndPersistence(t *testing.T) {
	state := t.TempDir()
	f, err := NewFeature(state)
	if err != nil {
		t.Fatal(err)
	}
	_, err = f.Action(map[string]any{"action": "configure", "config": spiderConfig(t, f)})
	if err != nil {
		t.Fatal(err)
	}
	frame := f.Render(0)[1]
	if frame[0] != 128 || frame[1] != 64 || frame[2] != 64 {
		t.Fatalf("motors/master: %v", frame[:3])
	}
	for _, slot := range []int{3, 12, 13, 14} {
		if frame[slot] != 0 {
			t.Fatalf("strobe/macro/speed/reset channel %d is not off", slot+1)
		}
	}
	for slot := 4; slot < 12; slot++ {
		if frame[slot] != 255 {
			t.Fatalf("LED %d is not enabled", slot-3)
		}
	}
	for slot := 15; slot < 512; slot++ {
		if frame[slot] != 0 {
			t.Fatalf("unexpected output at %d", slot+1)
		}
	}
	loaded, err := NewFeature(state)
	if err != nil {
		t.Fatal(err)
	}
	if string(loaded.Render(0)[1]) != string(frame) {
		t.Fatal("saved profile or patch did not survive reload")
	}
	if loaded.Running {
		t.Fatal("reload started output")
	}
	if _, err := os.Stat(filepath.Join(state, "show.json")); err != nil {
		t.Fatal(err)
	}
	for _, bpm := range []float64{120, 145, 180} {
		loaded.Config["bpm"] = bpm
		loaded.Config["effect"] = "Circle"
		if loaded.Render(0)[1][0] == loaded.Render(60 / bpm)[1][0] {
			t.Fatal("motor is not following the helper beat phase")
		}
	}
}

func TestCustomProfileValidation(t *testing.T) {
	f, err := NewFeature(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []string{"overlap", "overflow", "badSource", "badConstant", "builtinOverride", "missingVersion"} {
		t.Run(tc, func(t *testing.T) {
			c := spiderConfig(t, f)
			defs := c["customProfiles"].(map[string]any)
			def := defs["LED Mini Spider 15CH"].(map[string]any)
			switch tc {
			case "overlap":
				c["patch"] = append(c["patch"].([]any), map[string]any{"profile": "LED Mini Spider 15CH", "universe": 1.0, "address": 15.0})
			case "overflow":
				c["patch"].([]any)[0].(map[string]any)["address"] = 499.0
			case "badSource":
				def["channels"].([]any)[0].(map[string]any)["source"] = "execute"
			case "badConstant":
				def["channels"].([]any)[4].(map[string]any)["value"] = 256.0
			case "builtinOverride":
				defs["LED Par"] = def
			case "missingVersion":
				delete(def, "version")
			}
			if _, err := f.Validated(c); err == nil {
				t.Fatal("invalid profile/patch accepted")
			}
		})
	}
	_, err = f.Action(map[string]any{"action": "configure", "config": spiderConfig(t, f)})
	if err != nil {
		t.Fatal(err)
	}
	f.Running = true // No adapter opened: test only the configure guard.
	changed := spiderConfig(t, f)
	changed["customProfiles"].(map[string]any)["LED Mini Spider 15CH"].(map[string]any)["channels"].([]any)[0].(map[string]any)["source"] = "tilt"
	if _, err := f.Action(map[string]any{"action": "configure", "config": changed}); err == nil {
		t.Fatal("changed channel map while output is running")
	}
	f.Running = false
}

func TestBuiltInProfileUnchanged(t *testing.T) {
	f, err := NewFeature(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	c, err := f.Validated(map[string]any{"patch": []any{map[string]any{"profile": "LED Par", "universe": 1.0, "address": 1.0}}, "intensity": 17.0, "red": 21.0, "green": 22.0, "blue": 23.0})
	if err != nil {
		t.Fatal(err)
	}
	f.Config = c
	if got := f.Render(0)[1][:4]; string(got) != string([]byte{17, 21, 22, 23}) {
		t.Fatalf("built-in output changed: %v", got)
	}
}
