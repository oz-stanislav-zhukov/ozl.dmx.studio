package dmxstudio

import (
	"crypto/subtle"
	"maps"
	"path/filepath"
	"slices"

	"github.com/Cd1s/EngineX-OS/docs/mods/src/modkit"
)

// The caller holds Feature.mu. This path never configures audio, a fixture or a
// route. Only a current owner may persist one semantic source in a running show.
func (f *Feature) commitManualAudioSource(req map[string]any, now float64) (any, error) {
	if !f.Running || f.manual.ready == "" || f.manual.ready != f.manual.revision {
		return nil, modkit.Bad("manual source requires a running show and a current frame")
	}
	revision, _ := req["patchRevision"].(string)
	if revision != f.manual.revision {
		return nil, modkit.Bad("fixture patch changed; refresh the applied patch")
	}
	raw, _ := req["fixture"].(map[string]any)
	u, uok := strictManualInt(raw["universe"], 1, 32768)
	a, aok := strictManualInt(raw["address"], 1, 512)
	profile, pok := raw["profile"].(string)
	target := manualFixture{u, a, profile}
	field, _ := req["field"].(string)
	before, _ := req["before"].(string)
	source, _ := req["source"].(string)
	if len(req) != 7 || len(raw) != 3 || !uok || !aok || !pok || !isManualAudioField(field) ||
		(before != "manual" && !isManualAudioSource(before)) || (source != "manual" && !isManualAudioSource(source)) {
		return nil, modkit.Bad("invalid scoped channel source")
	}
	lease := f.manual.leases[target]
	token, _ := req["leaseToken"].(string)
	if lease == nil || lease.releasing || now >= lease.until || len(token) != 32 ||
		subtle.ConstantTimeCompare([]byte(token), []byte(lease.token)) != 1 {
		return nil, modkit.Bad("fixture control lease is missing, expired or owned by another operator")
	}
	var ch manualChannel
	matched := false
	patch, _ := objects(f.Config["patch"])
	for _, fx := range patch {
		if key := manualTarget(fx); key.Universe == u && key.Address == a {
			spec, safe := f.fixtureManualSpec(fx)
			candidate, exists := spec.channels[field]
			if matched || spec.fixture != target || !safe || !exists || candidate.motor {
				return nil, modkit.Bad("unavailable channel in applied layout")
			}
			matched, ch = true, candidate
		}
	}
	frame := f.frames[u]
	if !matched || len(frame) != 512 || (source != "manual" && ch.limit.Max <= ch.limit.Min) {
		return nil, modkit.Bad("unavailable channel or frame")
	}
	bindings, ok := f.Config[manualChannelAudioKey].([]manualAudioBinding)
	if !ok && f.Config[manualChannelAudioKey] != nil {
		return nil, modkit.Bad("unknown channel source state")
	}
	i := slices.IndexFunc(bindings, func(b manualAudioBinding) bool { return b.Fixture == target && b.Field == field })
	current := "manual"
	if i >= 0 {
		current = bindings[i].Source
	}
	if current != before {
		return nil, modkit.Bad("this channel source changed; refresh before choosing again")
	}
	delete(lease.raw, ch.index-(a-1))
	delete(lease.follow, ch.index-(a-1))
	if source != current {
		next := slices.Clone(bindings)
		switch {
		case source == "manual":
			next = slices.Delete(next, i, i+1)
		case i >= 0:
			next[i].Source = source
		case len(next) < maxManualChannelAudio:
			next = append(next, manualAudioBinding{target, field, source})
		default:
			return nil, modkit.Bad("at most 128 channel sources may be stored")
		}
		saved := maps.Clone(f.Config)
		saved[manualChannelAudioKey], saved["smokeArmed"] = next, false
		if err := modkit.SaveJSON(filepath.Join(f.state, "show.json"), saved); err != nil {
			return nil, err
		}
		f.Config[manualChannelAudioKey] = next
		if source == "manual" {
			// Pick up the last emitted byte, not the old pre-audio setpoint.
			lease.target[field] = max(ch.limit.Min, min(ch.limit.Max, int(frame[ch.index])))
		}
		delete(lease.audioResponse, field)
	}
	return map[string]any{"applied": true, "patchRevision": revision, "fixture": target, "field": field,
		"source": source, "leaseOwnerId": lease.owner}, nil
}
