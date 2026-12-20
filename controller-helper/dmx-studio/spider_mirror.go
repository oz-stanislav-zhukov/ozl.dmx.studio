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

// "syncWith": "universe:address" makes a fixture repeat, byte for byte, the
// final output of another fixture of the same profile (owner's request
// 2026-12-21: two Spiders as one). With "mirror" a Spider repeats it as a
// mirror image. Runs after every fixture is rendered, so whatever drove the
// leader (show, binds, manual) the follower shows the same.
func (f *Feature) syncFollowers(patch []map[string]any, frames map[int][]byte) {
	for _, fx := range patch {
		lead, ok := fx["syncWith"].(string)
		if !ok || lead == "" {
			continue
		}
		profile, _ := fx["profile"].(string)
		channels, ok := f.customProfiles[profile]
		if !ok {
			continue
		}
		var from map[string]any
		for _, other := range patch {
			if other["profile"] == profile && strconv.Itoa(int(num(other["universe"])))+":"+strconv.Itoa(int(num(other["address"]))) == lead {
				from = other
				break
			}
		}
		if from == nil || sameFixture(from, fx) {
			continue
		}
		src, dst := frames[int(num(from["universe"]))], frames[int(num(fx["universe"]))]
		a, b := int(num(from["address"]))-1, int(num(fx["address"]))-1
		if src == nil || dst == nil || a < 0 || b < 0 || a+len(channels) > len(src) || b+len(channels) > len(dst) {
			continue
		}
		copied := append([]byte(nil), src[a:a+len(channels)]...)
		if fx["mirror"] == true && profile == spiderShowProfile {
			copied = mirrorSpiderBytes(channels, copied)
		}
		for i, v := range copied {
			dst[b+i] = byte(min(channels[i].Max, int(v)))
		}
	}
}

func sameFixture(a, b map[string]any) bool {
	return num(a["universe"]) == num(b["universe"]) && num(a["address"]) == num(b["address"])
}

func mirrorSpiderBytes(channels []profileChannel, in []byte) []byte {
	at := map[string]int{}
	for i, ch := range channels {
		if _, seen := at[ch.Source]; !seen {
			at[ch.Source] = i
		}
	}
	out := append([]byte(nil), in...)
	pan, okP := at["pan"]
	tilt, okT := at["tilt"]
	if okP && okT {
		out[pan], out[tilt] = 255-in[tilt], 255-in[pan]
	}
	for i := 1; i <= 8; i++ {
		x, okX := at["led"+strconv.Itoa(i)]
		y, okY := at["led"+strconv.Itoa(9-i)]
		if okX && okY {
			out[x] = in[y]
		}
	}
	return out
}
