package dmxstudio

import (
	"maps"

	"github.com/Cd1s/EngineX-OS/docs/mods/src/modkit"
)

const (
	studioAutoReferenceBPM = 120.0
	studioAutoDimmerLimit  = 180.0
)

var studioAutoControls = map[string]any{
	"musicMode":       "hybrid",
	"showProgram":     "music",
	"showStyle":       "balanced",
	"effect":          "Circle",
	"followDeck":      true,
	"midiClock":       false,
	"speed":           4.0,
	"phraseBeats":     0.0,
	"showPhraseBeats": 16.0,
	"pan":             32768.0,
	"tilt":            32768.0,
	"width":           10000.0,
	"height":          14000.0,
	"red":             255.0,
	"green":           255.0,
	"blue":            255.0,
	"white":           125.0,

	// Studio ownership does not promote dormant opt-ins into hardware
	// laser / strobe triggers. The existing soft RGBW score is independent.
	"showLasers":       false,
	"showYellowStrobe": false,
}

func studioOwnsLights(c map[string]any) bool {
	return c["studioAuto"] == true
}

func studioAutoValue(c map[string]any, key string) any {
	if !studioOwnsLights(c) {
		return c[key]
	}
	switch key {
	case "bpm":
		return studioAutoReferenceBPM
	case "showStyle":
		// The stored visual style is honored without changing motion bounds.
		switch c["showStyle"] {
		case "ambient", "balanced", "energetic":
			return c["showStyle"]
		}
		return studioAutoControls["showStyle"]
	case "intensity":
		return min(studioAutoDimmerLimit, num(c["intensity"]))
	}
	if v, overridden := studioAutoControls[key]; overridden {
		return v
	}
	return c[key]
}

func studioRenderConfig(c map[string]any) map[string]any {
	if !studioOwnsLights(c) {
		return c
	}
	out := maps.Clone(c)
	maps.Copy(out, studioAutoControls)
	out["showStyle"] = studioAutoValue(c, "showStyle")
	out["intensity"] = studioAutoValue(c, "intensity")
	out["bpm"] = studioAutoReferenceBPM
	return out
}

// Keep the previously verified Studio motion budget even when the operator
// wants a brighter or faster-changing visual accent. Legacy is unchanged.
func studioMotionStyle(c map[string]any, selected string) string {
	if studioOwnsLights(c) {
		return "balanced"
	}
	return selected
}

func studioTimingBPM(c map[string]any) float64 {
	if studioOwnsLights(c) {
		return studioAutoReferenceBPM
	}
	return c["bpm"].(float64)
}

func studioFollowDeck(c map[string]any) bool {
	return studioOwnsLights(c) || c["followDeck"] == true
}

func validateStudioAuto(c map[string]any, patch []map[string]any, custom map[string][]profileChannel) error {
	if _, ok := c["studioAuto"].(bool); !ok {
		return modkit.Bad("studioAuto must be boolean")
	}
	if !studioOwnsLights(c) {
		return nil
	}
	if len(patch) == 0 {
		return modkit.Bad("Studio Auto requires a verified applied fixture patch")
	}
	for _, fx := range patch {
		name, _ := fx["profile"].(string)
		known, ok := knownManualLayouts[name]
		channel := custom[name]
		if !ok || len(known) != len(channel) {
			return modkit.Bad("Studio Auto requires a verified Spider or BEKBOES layout")
		}
		for i, expected := range known {
			if channel[i].Source != expected {
				return modkit.Bad("Studio Auto profile does not match the verified channel layout")
			}
		}
	}
	return nil
}

func studioAutoStatus(c map[string]any, clock map[string]any) map[string]any {
	if !studioOwnsLights(c) {
		return map[string]any{"enabled": false}
	}
	source := "reference"
	if clock["source"] == "deck" {
		source = "deck"
	}
	return map[string]any{
		"enabled": true, "musicMode": "hybrid", "showProgram": "music", "showStyle": studioAutoValue(c, "showStyle"),
		"motionStyle": studioMotionStyle(c, "balanced"),
		"followDeck": true, "midiClock": false, "tempoSource": source,
		"masterCap": studioAutoValue(c, "intensity"), "masterRequested": num(c["intensity"]), "masterLimit": studioAutoDimmerLimit,
		"showPhraseBeats": studioAutoControls["showPhraseBeats"],
	}
}
