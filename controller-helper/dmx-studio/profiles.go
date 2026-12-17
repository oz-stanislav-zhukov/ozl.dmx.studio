package dmxstudio

import (
	"strings"

	"github.com/Cd1s/EngineX-OS/docs/mods/src/modkit"
)

// Custom profiles are data in show.json, never executable code. Built-in profiles
// keep their original channel layout and cannot be replaced by a custom name.
type profileChannel struct {
	Source string
	Value  int
	Max    int
}

func parseProfiles(raw any) (map[string][]profileChannel, error) {
	out := map[string][]profileChannel{}
	if raw == nil {
		return out, nil
	}
	profiles, ok := raw.(map[string]any)
	if !ok || len(profiles) > 64 {
		return nil, modkit.Bad("customProfiles must be an object, maximum 64 profiles")
	}
	for name, item := range profiles {
		if strings.TrimSpace(name) != name || len(name) == 0 || len(name) > 96 {
			return nil, modkit.Bad("invalid custom profile name")
		}
		if _, exists := Profiles[name]; exists {
			return nil, modkit.Bad("cannot replace built-in profile %s", name)
		}
		def, ok := item.(map[string]any)
		if !ok {
			return nil, modkit.Bad("profile %s must be an object", name)
		}
		if version, err := modkit.Integer(def["version"], 1, 1); err != nil || version != 1 {
			return nil, modkit.Bad("profile %s requires version 1", name)
		}
		channels, ok := objects(def["channels"])
		if !ok || len(channels) < 1 || len(channels) > 512 {
			return nil, modkit.Bad("profile %s requires 1..512 channels", name)
		}
		for _, ch := range channels {
			source, _ := ch["source"].(string)
			value := 0
			switch source {
			case "pan", "panFine", "tilt", "tiltFine", "intensity", "red", "green", "blue", "zero",
				"laserRed1", "laserRed2", "laserGreen1", "laserGreen2", "yellowStrobe",
				"white", "panelPan", "panelTilt",
				"led1", "led2", "led3", "led4", "led5", "led6", "led7", "led8":
				if _, exists := ch["value"]; exists {
					return nil, modkit.Bad("profile %s: value is only valid for constant channels", name)
				}
			case "constant":
				var err error
				value, err = modkit.Integer(ch["value"], 0, 255)
				if err != nil {
					return nil, modkit.Bad("profile %s: constant requires an integer 0..255", name)
				}
			default:
				return nil, modkit.Bad("profile %s: unknown source %q", name, source)
			}
			maximum := 255
			if rawMax, exists := ch["max"]; exists {
				var err error
				maximum, err = modkit.Integer(rawMax, 0, 255)
				if err != nil {
					return nil, modkit.Bad("profile %s: max requires an integer 0..255", name)
				}
			}
			// Owner reports a mechanical stop near the upper pan endpoint.
			// Keep the canonical BEKBOES pan cap even for older imported profiles.
			if name == "BEKBOES DW-8BLL 18CH" && len(out[name]) == 0 {
				maximum = min(maximum, 235)
			}
			out[name] = append(out[name], profileChannel{Source: source, Value: value, Max: maximum})
		}
	}
	return out, nil
}

func profileWidth(name string, custom map[string][]profileChannel) int {
	if channels, ok := Profiles[name]; ok {
		return len(channels)
	}
	return len(custom[name])
}

func (f *Feature) profileSummary() map[string][]string {
	out := map[string][]string{}
	for name, channels := range Profiles {
		out[name] = channels
	}
	for name, channels := range f.customProfiles {
		for _, channel := range channels {
			out[name] = append(out[name], channel.Source)
		}
	}
	return out
}
