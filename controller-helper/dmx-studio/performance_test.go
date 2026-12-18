package dmxstudio

import (
	"encoding/json"
	"math"
	"os"
	"testing"
	"time"
)

func loadProfileFile(t *testing.T, path string) map[string]any {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var def map[string]any
	if err := json.Unmarshal(data, &def); err != nil {
		t.Fatal(err)
	}
	return def
}

// showFeature patches the Spider at A001 (15CH) and BEKBOES at A016 (18CH)
// on universe 1, matching the operator-measured layout without overlap.
func showFeature(t *testing.T) *Feature {
	t.Helper()
	f, err := NewFeature(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	c, err := f.Validated(map[string]any{
		"customProfiles": map[string]any{
			"BEKBOES DW-8BLL 18CH":      loadProfileFile(t, "../../profiles/bekboes-dw-8bll-18ch.json"),
			"LED Mini Spider 15CH Show": loadProfileFile(t, "../../profiles/mini-spider-show-15ch.json"),
		},
		"outputs": []any{map[string]any{"protocol": "ftdi", "universe": 1.0, "device": "/dev/ttyUSB0"}},
		"patch": []any{
			map[string]any{"profile": "LED Mini Spider 15CH Show", "universe": 1.0, "address": 1.0},
			map[string]any{"profile": "BEKBOES DW-8BLL 18CH", "motionEnabled": true, "universe": 1.0, "address": 16.0},
		},
		"effect": "Static", "musicMode": "beat", "intensity": 200.0,
	})
	if err != nil {
		t.Fatal(err)
	}
	f.Config = c
	f.customProfiles, _ = parseProfiles(c["customProfiles"])
	return f
}

const (
	spiBase = 0  // Spider frame offset (address 1)
	bekBase = 15 // BEKBOES frame offset (address 16)
)

// Protected channels that must stay zero everywhere: BEKBOES auto-rotation,
// motor smoothness, strobe, lasers, strobe speed, macros; Spider strobe,
// macro, macro speed, reset.
var bekProtected = []int{2, 3, 7, 12, 13, 14, 15, 16, 17}
var spiProtected = []int{3, 12, 13, 14}

func TestShowProtectedChannelsStayZero(t *testing.T) {
	f := showFeature(t)
	f.Config["intensity"] = 220.0
	for _, style := range []string{"balanced", "energetic", "ambient"} {
		f.Config["showStyle"] = style
		for _, mode := range []string{"beat", "audio", "hybrid"} {
			f.Config["musicMode"] = mode
			generation := f.audio.generation
			f.audio.publish(audioSnapshot{Enabled: true, Available: true, State: "listening", Level: .8, Bass: .7, Mid: .5, High: .4, Hit: .6, Response: .7}, time.Now(), generation)
			for _, tm := range []float64{0, 0.7, 3.3, 17.9, 61.25, 240.0} {
				frame := f.Render(tm)[1]
				if frame == nil {
					t.Fatal("no universe 1 frame")
				}
				for _, off := range bekProtected {
					if frame[bekBase+off] != 0 {
						t.Fatalf("%s/%s t=%v: BEKBOES protected channel %d is %d", style, mode, tm, off+1, frame[bekBase+off])
					}
				}
				for _, off := range spiProtected {
					if frame[spiBase+off] != 0 {
						t.Fatalf("%s/%s t=%v: Spider protected channel %d is %d", style, mode, tm, off+1, frame[spiBase+off])
					}
				}
			}
		}
	}
}

func TestShowMovementSlewBounded(t *testing.T) {
	f := showFeature(t)
	f.Config["showStyle"] = "energetic" // fastest allowed slew
	f.Config["musicMode"] = "beat"
	f.Config["width"] = 30000.0
	f.Config["height"] = 30000.0
	prevPan, prevTilt := -1.0, -1.0
	for i := 1; i < 90; i++ {
		tm := float64(i) / 30
		frame := f.Render(tm)[1]
		pan := float64(frame[spiBase]) * 256
		tilt := float64(frame[spiBase+1]) * 256
		// Coarse counts per second bound, one frame at 30 Hz, plus 16-bit fine
		// slack and a small tolerance for float rounding.
		limit := 80.0/frameRate*256 + 512
		if prevPan >= 0 {
			if d := math.Abs(pan - prevPan); d > limit {
				t.Fatalf("pan jumped %v at t=%v", d, tm)
			}
			if d := math.Abs(tilt - prevTilt); d > limit {
				t.Fatalf("tilt jumped %v at t=%v", d, tm)
			}
		}
		prevPan, prevTilt = pan, tilt
	}
}

func TestShowVariesOverPhrasesAndFixtures(t *testing.T) {
	f := showFeature(t)
	f.Config["showStyle"] = "balanced"
	f.Config["musicMode"] = "beat"
	f.Config["showPhraseBeats"] = 16.0
	// Sample the BEKBOES red channel late in each of four phrases so the
	// phrase palette blend has settled, and collect LED levels.
	reds := map[int]bool{}
	leds := map[int]bool{}
	for phrase := 0; phrase < 4; phrase++ {
		tm := (float64(phrase)*16 + 4) * 60 / 120
		frame := f.Render(tm)[1]
		reds[int(frame[bekBase+8])] = true
		for slot := 4; slot < 12; slot++ {
			leds[int(frame[slot])] = true
		}
	}
	if len(reds) < 3 {
		t.Fatalf("palette did not change across phrases: %v", reds)
	}
	if len(leds) < 6 {
		t.Fatalf("LED slots did not vary: %v", leds)
	}
	// Fixtures must not be identical: different pan at the same instant.
	var frame []byte
	for i := 0; i <= 240; i++ {
		frame = f.Render(8 + float64(i)/30)[1]
	}
	panA := int(frame[spiBase])
	panB := int(frame[bekBase])
	if panA == panB {
		t.Fatal("fixtures moved identically (no per-fixture offsets)")
	}
}

func TestShowManualCompatibility(t *testing.T) {
	f := showFeature(t)
	// Style manual: legacy behavior with the new sources at their manual values.
	f.Config["showStyle"] = "manual"
	f.Config["musicMode"] = "beat"
	f.Config["white"] = 200.0
	frame := f.Render(5)[1]
	for slot := 4; slot < 12; slot++ {
		if frame[spiBase+slot] != 255 {
			t.Fatalf("manual LED %d is %d, want 255", slot-3, frame[spiBase+slot])
		}
	}
	if frame[bekBase+11] != 200 {
		t.Fatalf("manual white is %d, want config white 200", frame[bekBase+11])
	}
	if frame[bekBase+4] != 128 || frame[bekBase+5] != 128 {
		t.Fatalf("manual panel axes not centered: %d %d", frame[bekBase+4], frame[bekBase+5])
	}
	// Music mode off overrides any selected style.
	f.Config["musicMode"] = "off"
	f.Config["showStyle"] = "balanced"
	frame = f.Render(5)[1]
	for slot := 4; slot < 12; slot++ {
		if frame[spiBase+slot] != 255 {
			t.Fatalf("mode off changed LED %d to %d", slot-3, frame[spiBase+slot])
		}
	}
	if frame[bekBase+11] != 200 || frame[bekBase+4] != 128 {
		t.Fatal("mode off changed white/panel axes")
	}
}

func TestShowQuietAndStaleAudio(t *testing.T) {
	f := showFeature(t)
	f.Config["showStyle"] = "ambient"
	f.Config["musicMode"] = "audio"
	f.Config["intensity"] = 200.0
	generation := f.audio.generation
	// Silent but fresh audio: master dimmers follow the (zero) response.
	f.audio.publish(audioSnapshot{Enabled: true, Available: true, State: "silent", Level: 0, Response: 0}, time.Now(), generation)
	frame := f.Render(1)[1]
	if frame[spiBase+2] != 0 || frame[bekBase+6] != 0 {
		t.Fatal("silent audio lit a master dimmer")
	}
	for _, off := range bekProtected {
		if frame[bekBase+off] != 0 {
			t.Fatalf("silent audio enabled protected BEKBOES channel %d", off+1)
		}
	}
	// Stale audio: fail closed, master dimmers off, protected channels zero.
	f.audio.publish(audioSnapshot{Enabled: true, Available: true, State: "listening", Level: 1, Response: 1}, time.Now().Add(-time.Second), generation)
	frame = f.Render(2)[1]
	if frame[spiBase+2] != 0 {
		t.Fatal("stale audio lit the Spider master dimmer")
	}
	if frame[bekBase+6] != 0 {
		t.Fatal("stale audio lit the BEKBOES master dimmer")
	}
	for _, off := range bekProtected {
		if frame[bekBase+off] != 0 {
			t.Fatalf("stale audio enabled protected BEKBOES channel %d", off+1)
		}
	}
	for _, off := range spiProtected {
		if frame[spiBase+off] != 0 {
			t.Fatalf("stale audio enabled protected Spider channel %d", off+1)
		}
	}
}

func TestShowConfigValidation(t *testing.T) {
	f, err := NewFeature(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []map[string]any{
		{"showStyle": "disco"},
		{"showPhraseBeats": 3},
		{"showPhraseBeats": 65},
		{"showPhraseBeats": 16.5},
		{"white": 256},
		{"white": -1},
	} {
		if _, err := f.Validated(tc); err == nil {
			t.Fatalf("accepted invalid %v", tc)
		}
	}
	c, err := f.Validated(map[string]any{"showStyle": "energetic", "showPhraseBeats": 8, "white": 128})
	if err != nil {
		t.Fatal(err)
	}
	if c["showStyle"] != "energetic" || c["showPhraseBeats"] != 8.0 || c["white"] != 128.0 {
		t.Fatal("show config did not persist through validation")
	}
	// Defaults keep the legacy manual behavior.
	fresh, _ := NewFeature(t.TempDir())
	if fresh.Config["showStyle"] != "manual" || fresh.Config["showPhraseBeats"] != 16.0 || fresh.Config["white"] != 255.0 {
		t.Fatal("show defaults changed")
	}
	st, _ := fresh.Status()
	caps := st.(map[string]any)["capabilities"].(map[string]any)
	if caps["lightingShow"] != 1 {
		t.Fatal("lightingShow capability missing")
	}
}

func TestShowCapsAndSeek(t *testing.T) {
	f := showFeature(t)
	f.Config["showStyle"], f.Config["musicMode"] = "balanced", "beat"
	f.Config["white"], f.Config["speed"] = 0.0, 20.0
	patch, _ := objects(f.Config["patch"])
	fr := f.beginShow(f.Config, -100, 1, patch)
	if fr.period != 20 {
		t.Fatal("slower user speed ignored")
	}
	fr.hit = 1
	v := f.showValues(fr, f.Config, patch[1], -100, map[string]int{})
	if v["white"] != 0 {
		t.Fatal("white exceeded zero cap on a hit")
	}
	// First-frame movement, including panels, starts at center and slews.
	// BEK half-heads center below 128 (128+ selects rotation).
	if math.Abs(float64(v["pan"])-128) > 3 || v["panelPan"] > 127 {
		t.Fatal("first-frame motor jump")
	}
	f.Config["width"], f.Config["height"] = 0.0, 0.0
	f.perf = newShowEngine()
	fr = f.beginShow(f.Config, 300, 2, patch)
	v = f.showValues(fr, f.Config, patch[1], 300, map[string]int{})
	if v["panelPan"] != 127 || v["panelTilt"] != 127 {
		t.Fatal("panel motion ignored zero extent")
	}
}
