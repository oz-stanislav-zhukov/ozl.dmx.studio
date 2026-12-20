package dmxstudio

import "strconv"

// A second Spider patched on its own address can hang as the mirror image of
// the first (owner's request 2026-12-21): with "mirror": true its two leg
// motors swap and turn the other way, and its LEDs swap legs, so both Spiders
// face the middle and their colours run symmetrically. Only the automatic
// sources are mirrored: manual and raw channel bytes stay exactly as sent.
func mirrorSpider(fx map[string]any, src map[string]int) map[string]int {
	if fx["mirror"] != true || fx["profile"] != spiderShowProfile {
		return src
	}
	out := make(map[string]int, len(src))
	for key, value := range src {
		out[key] = value
	}
	out["pan"], out["tilt"] = 255-clampByte(src["tilt"]), 255-clampByte(src["pan"])
	for i := 1; i <= 8; i++ {
		out["led"+strconv.Itoa(i)] = src["led"+strconv.Itoa(9-i)]
	}
	return out
}

func clampByte(v int) int { return max(0, min(255, v)) }
