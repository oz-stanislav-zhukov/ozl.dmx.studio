package dmxstudio

import (
	"io"
	"os"
	"path/filepath"
	"strconv"

	"github.com/Cd1s/EngineX-OS/docs/mods/src/modkit"
)

type fixturePosition struct {
	X float64 `json:"x"`
	Y float64 `json:"y"`
}

func validatedFixturePosition(x, y any) (fixturePosition, bool) {
	px, okX := modkit.Float(x)
	py, okY := modkit.Float(y)
	// Range comparisons also reject NaN and both infinities.
	return fixturePosition{X: px, Y: py}, okX && okY && px >= 0 && px <= 1 && py >= 0 && py <= 1
}

func positionArgument(raw any) (fixturePosition, bool) {
	obj, ok := raw.(map[string]any)
	if !ok || len(obj) != 2 {
		return fixturePosition{}, false
	}
	return validatedFixturePosition(obj["x"], obj["y"])
}

func (f *Feature) fixturePositionRevisionLocked() string {
	return f.manual.revision + "." + strconv.FormatUint(f.positionSequence, 36)
}

func patchWithFixturePosition(raw any, target manualFixture, before, next fixturePosition) ([]any, error) {
	rows, ok := raw.([]any)
	if !ok {
		return nil, modkit.Bad("applied patch is unavailable")
	}
	index := -1
	var entry map[string]any
	for i, item := range rows {
		fx, obj := item.(map[string]any)
		if obj && manualTarget(fx) == target {
			if index >= 0 {
				return nil, modkit.Bad("ambiguous fixture identity")
			}
			index, entry = i, fx
		}
	}
	if index < 0 {
		return nil, modkit.Bad("fixture is not in the applied patch")
	}
	current, positioned := validatedFixturePosition(entry["x"], entry["y"])
	if !positioned || before != current {
		return nil, modkit.Bad("fixture position changed; refresh the applied patch")
	}
	fx := make(map[string]any, len(entry))
	for key, value := range entry {
		fx[key] = value
	}
	fx["x"], fx["y"] = next.X, next.Y
	updated := append([]any(nil), rows...)
	updated[index] = fx
	return updated, nil
}

func readPositionShow(path string) (map[string]any, error) {
	file, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	const maxShow = 1 << 20
	raw, err := io.ReadAll(io.LimitReader(file, maxShow+1))
	if err != nil {
		return nil, err
	}
	if len(raw) > maxShow {
		return nil, modkit.Bad("saved patch exceeds the layout edit size limit")
	}
	return modkit.Decode(raw)
}

// setFixturePositionLocked changes presentation metadata, not the output patch
// identity. With the ordinary patch-revision guard plus an exact previous XY,
// simultaneous layout writers cannot overwrite each other with a stale release.
// Called only under Feature.Action's mutex.
func (f *Feature) setFixturePositionLocked(req map[string]any) (any, error) {
	if len(req) != 5 {
		return nil, modkit.Bad("invalid fixture position request")
	}
	if f.Running {
		return nil, modkit.Bad("stop output before moving fixture positions")
	}
	revision, _ := req["patchRevision"].(string)
	if revision == "" || revision != f.manual.revision {
		return nil, modkit.Bad("fixture patch changed; refresh the applied patch")
	}
	identity, _ := req["fixture"].(map[string]any)
	u, validU := strictManualInt(identity["universe"], 1, 32768)
	a, validA := strictManualInt(identity["address"], 1, 512)
	profile, validProfile := identity["profile"].(string)
	if len(identity) != 3 || !validU || !validA || !validProfile || profile == "" {
		return nil, modkit.Bad("invalid fixture identity")
	}
	before, validBefore := positionArgument(req["from"])
	next, validNext := positionArgument(req["position"])
	if !validBefore || !validNext {
		return nil, modkit.Bad("fixture positions must be numeric x and y in 0..1")
	}

	target := manualFixture{u, a, profile}
	updated, err := patchWithFixturePosition(f.Config["patch"], target, before, next)
	if err != nil {
		return nil, err
	}
	ack := map[string]any{"applied": true, "patchRevision": revision, "fixture": target, "position": next}
	if next == before {
		return ack, nil
	}

	// Patch the already-applied disk configuration, not a new snapshot of
	// runtime-only settings (e.g. clock follow). Validate its old XY too.
	path := filepath.Join(f.state, "show.json")
	saved, err := readPositionShow(path)
	if err != nil {
		return nil, err
	}
	stored, err := patchWithFixturePosition(saved["patch"], target, before, next)
	if err != nil {
		return nil, err
	}
	saved["patch"] = stored
	if err := modkit.SaveJSON(path, saved); err != nil {
		return nil, err
	}
	f.Config["patch"] = updated
	f.positionSequence++
	return ack, nil
}
