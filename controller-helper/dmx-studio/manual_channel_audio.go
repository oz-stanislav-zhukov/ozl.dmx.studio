package dmxstudio

import (
	"math"
	"slices"

	"github.com/Cd1s/EngineX-OS/docs/mods/src/modkit"
)

const manualChannelAudioKey = "manualChannelAudioBindings"
const maxManualChannelAudio = 128

type manualAudioBinding struct {
	Fixture manualFixture `json:"fixture"`
	Field   string        `json:"field"`
	Source  string        `json:"source"`
}
type manualAudioView struct {
	Source string `json:"source"`
	Phase  string `json:"phase"`
}

func isManualAudioField(field string) bool {
	switch field {
	case "intensity", "red", "green", "blue", "white", "led1", "led2", "led3", "led4", "led5", "led6", "led7", "led8":
		return true
	default:
		return false
	}
}
func isManualAudioSource(source string) bool {
	switch source {
	case "level", "bass", "mid", "high", "hit":
		return true
	default:
		return false
	}
}

func decodeManualChannelAudio(raw any) ([]manualAudioBinding, error) {
	if raw == nil {
		return nil, nil
	}
	if already, ok := raw.([]manualAudioBinding); ok {
		return already, nil // Internal, validated state from the last configure.
	}
	records, ok := objects(raw)
	if !ok || len(records) > maxManualChannelAudio {
		return nil, modkit.Bad("manual channel audio bindings must be a list of at most 128 entries")
	}
	out := make([]manualAudioBinding, 0, len(records))
	for _, row := range records {
		target, _ := row["fixture"].(map[string]any)
		universe, goodU := strictManualInt(target["universe"], 1, 32768)
		address, goodA := strictManualInt(target["address"], 1, 512)
		profile, goodP := target["profile"].(string)
		field, _ := row["field"].(string)
		source, _ := row["source"].(string)
		if len(row) != 3 || len(target) != 3 || !goodU || !goodA || !goodP || !isManualAudioField(field) || !isManualAudioSource(source) {
			return nil, modkit.Bad("unsupported manual channel audio binding")
		}
		binding := manualAudioBinding{Fixture: manualFixture{universe, address, profile}, Field: field, Source: source}
		for _, previous := range out {
			if previous.Fixture == binding.Fixture && previous.Field == binding.Field {
				return nil, modkit.Bad("duplicate manual channel audio binding")
			}
		}
		out = append(out, binding)
	}
	return out, nil
}

func validateManualChannelAudio(c map[string]any, patch []map[string]any, profiles map[string][]profileChannel) error {
	if _, exists := c[manualChannelAudioKey]; !exists {
		return nil
	}
	bindings, err := decodeManualChannelAudio(c[manualChannelAudioKey])
	if err != nil {
		return err
	}
	allowed := make(map[manualFixture][]string)
	for _, configured := range patch {
		target := manualTarget(configured)
		exact, ok := knownManualLayouts[target.Profile]
		channels := profiles[target.Profile]
		if !ok || len(exact) != len(channels) {
			continue
		}
		valid := true
		for index, role := range exact {
			if channels[index].Source != role {
				valid = false
				break
			}
		}
		if valid {
			allowed[target] = exact
		}
	}
	canonical := make([]manualAudioBinding, 0, len(bindings))
	for _, binding := range bindings {
		// A fixture that was moved, removed or repatched never picks up an old
		// binding. Only the exact applied identity and known role survive.
		if slices.Contains(allowed[binding.Fixture], binding.Field) {
			canonical = append(canonical, binding)
		}
	}
	c[manualChannelAudioKey] = canonical
	return nil
}

func validateManualChannelAudioBefore(req, current map[string]any) error {
	raw, ok := req["manualChannelAudioBefore"]
	if !ok {
		return nil // Legacy configure leaves the field unchanged when omitted.
	}
	expected, err := decodeManualChannelAudio(raw)
	if err != nil {
		return err
	}
	actual, _ := current[manualChannelAudioKey].([]manualAudioBinding)
	if !slices.Equal(expected, actual) {
		return modkit.Bad("manual channel audio bindings changed; refresh before applying")
	}
	return nil
}

func (f *Feature) manualAudioSources(target manualFixture) map[string]string {
	var sources map[string]string
	bindings, _ := f.Config[manualChannelAudioKey].([]manualAudioBinding)
	for _, binding := range bindings {
		if binding.Fixture != target {
			continue
		}
		if sources == nil {
			sources = make(map[string]string)
		}
		sources[binding.Field] = binding.Source
	}
	return sources
}

func liveManualAudioLevel(audio audioSnapshot, source string) (float64, bool) {
	if !audio.Enabled || !audio.Available || audio.AgeMS < 0 || audio.AgeMS > 300 {
		return 0, false
	}
	if audio.State == "silent" {
		return 0, true // A measured silent frame is different from a missing input.
	}
	if audio.State != "listening" {
		return 0, false
	}
	var level float64
	switch source {
	case "level":
		level = audio.Level
	case "bass":
		level = audio.Bass
	case "mid":
		level = audio.Mid
	case "high":
		level = audio.High
	case "hit":
		level = audio.Hit
	default:
		return 0, false
	}
	if math.IsNaN(level) || math.IsInf(level, 0) {
		return 0, false
	}
	return unit(level), true
}

func (f *Feature) manualAudioStatus(spec fixtureManualSpec, mode string, ready bool) map[string]manualAudioView {
	sources := f.manualAudioSources(spec.fixture)
	if len(sources) == 0 {
		return nil
	}
	out := make(map[string]manualAudioView, len(sources))
	enabled := f.Running && ready && mode == "manual"
	var audio audioSnapshot
	if enabled {
		audio = f.audio.snapshot()
	}
	for field, source := range sources {
		ch, ok := spec.channels[field]
		if !ok || ch.motor || !isManualAudioField(field) {
			continue
		}
		phase := "stored"
		if enabled && ch.limit.Max > 0 {
			phase = "waiting"
			if _, fresh := liveManualAudioLevel(audio, source); fresh {
				phase = "tracking"
			}
		}
		out[field] = manualAudioView{Source: source, Phase: phase}
	}
	return out
}
