package dmxstudio

import (
	"bytes"
	"math"
	"reflect"
	"strings"
	"testing"
	"time"
)

func configureStudioAutoTest(t *testing.T, f *Feature, values map[string]any) {
	t.Helper()
	if _, err := f.Action(map[string]any{"action": "configure", "config": values}); err != nil {
		t.Fatal(err)
	}
}

func stationaryOperatorSettings() map[string]any {
	return map[string]any{
		"musicMode": "hybrid", "showProgram": "music", "showStyle": "balanced", "effect": "Circle",
		"pan": 9728.0, "tilt": 9728.0, "width": 0.0, "height": 0.0, "speed": 1.0,
		"red": 0.0, "green": 8.0, "blue": 0.0, "white": 0.0, "intensity": 200.0,
		"bpm": 141.0, "followDeck": false, "phraseBeats": 8.0, "midiClock": true,
		"showLasers": true, "showYellowStrobe": true, "showYellowSpeed": 201.0,
	}
}

func checkStudioAutoProtected(t *testing.T, frame []byte, tick int) {
	checkStudioChannels(t, frame, tick, false)
}
func checkStudioChannels(t *testing.T, frame []byte, tick int, rotating bool) {
	t.Helper()
	for _, group := range []struct {
		base      int
		protected []int
	}{{spiBase, spiProtected}, {bekBase, bekProtected}} {
		for _, offset := range group.protected {
			if rotating && group.base == bekBase && offset == 2 {
				if frame[17] == 127 || frame[17] == 128 {
					t.Fatal("unmeasured rotation midpoint")
				}
				continue
			}
			if got := frame[group.base+offset]; got != 0 {
				t.Fatalf("tick %d: protected A%03d = %d", tick, group.base+offset+1, got)
			}
		}
	}
}

func TestStudioAutoOwnsLightingAndTimingOnlyWhenAppliedStopped(t *testing.T) {
	f := scoredFeature(t)
	raw := stationaryOperatorSettings()
	raw["musicMode"] = "beat"
	configureStudioAutoTest(t, f, raw)
	if f.Config["studioAuto"] != false || f.audio.snapshot().Enabled {
		t.Fatal("the preserved default is manual ownership and tempo-only audio disabled")
	}
	f.Running = true // memory only: no routes are opened
	if _, err := f.Action(map[string]any{"action": "configure", "config": map[string]any{"studioAuto": true}}); err == nil ||
		!strings.Contains(err.Error(), "stop output") || f.Config["studioAuto"] != false {
		t.Fatalf("ownership change while running: %v", err)
	}
	f.Running = false
	n := f.now()
	f.clock.update(n, n, 141, clockSample{deck: 1, sourceOrigin: "panel", bpm: 142, playing: true, position: math.NaN()})
	configureStudioAutoTest(t, f, map[string]any{"studioAuto": true})
	if f.clock.deck != 0 || !f.audio.snapshot().Enabled || f.audio.snapshot().State != "connecting" || f.midiRunning || f.Running || len(f.Routes) != 0 {
		t.Fatal("new ownership must release the external clock, enable local audio, and neither start output nor MIDI")
	}
	for key, value := range raw {
		if !reflect.DeepEqual(f.Config[key], value) {
			t.Fatalf("manual setting %s changed: %v != %v", key, f.Config[key], value)
		}
	}
	for _, req := range []map[string]any{{"action": "follow", "enabled": false}, {"action": "clock"}} {
		if _, err := f.Action(req); err == nil {
			t.Fatal("legacy owner must not control Auto tempo")
		}
	}
	f.lastExternalClock = f.now() // ignored even if a formerly accepted panel push is fresh
	n = f.now()
	f.clock.update(n, n, 120, clockSample{deck: 1, sourceOrigin: "local", sourceID: "offline-a", bpm: 128.001, playing: true, position: math.NaN()})
	status := f.statusLocked()
	clock := status["clock"].(map[string]any)
	auto := status["studioAutoV1"].(map[string]any)
	if cap := status["capabilities"].(map[string]any)["studioAuto"]; cap != 1 {
		t.Fatalf("missing capability: %v", cap)
	}
	if auto["masterCap"] != 200.0 || auto["tempoSource"] != "deck" || clock["bpm"] != 128.001 || clock["followDeck"] != true {
		t.Fatalf("effective status vs raw: clock=%v, auto=%v", clock, auto)
	}
	f.clock.updated -= clockStale + 1
	status = f.statusLocked()
	if status["clock"].(map[string]any)["bpm"] != 120.0 || status["studioAutoV1"].(map[string]any)["tempoSource"] != "reference" {
		t.Fatalf("stale deck should fall back to an explicitly named internal reference: %v", status["clock"])
	}
	// Persistent ownership is not a running state or a lease. Raw trims survive.
	reboot, err := NewFeature(f.state)
	if err != nil || reboot.Running || !studioOwnsLights(reboot.Config) || !reboot.audio.snapshot().Enabled || reboot.midiRunning {
		t.Fatalf("stored config restoration must stay stopped: %v", err)
	}
	configureStudioAutoTest(t, reboot, map[string]any{"studioAuto": false})
	for key, value := range raw {
		if key == "showYellowSpeed" && num(reboot.Config[key]) == num(value) {
			continue // JSON restores this validated integer input as a float64.
		}
		if !reflect.DeepEqual(reboot.Config[key], value) {
			t.Errorf("manual setting %s did not return: %v != %v", key, reboot.Config[key], value)
		}
	}
}

func TestStudioAutoRejectsUnverifiedPatchAndLooseTypes(t *testing.T) {
	f := showFeature(t)
	for _, bad := range []map[string]any{
		{"studioAuto": "true"},
		{"studioAuto": true, "patch": []any{}},
		{"studioAuto": true, "patch": []any{map[string]any{"profile": "RGB", "address": 1.0, "universe": 1.0}}},
	} {
		if _, err := f.Action(map[string]any{"action": "configure", "config": bad}); err == nil || studioOwnsLights(f.Config) {
			t.Fatalf("unexpected acceptance: %v", bad)
		}
	}
	original := loadProfileFile(t, "../../profiles/bekboes-dw-8bll-18ch.json")
	original["channels"].([]any)[15].(map[string]any)["source"] = "red"
	if _, err := f.Action(map[string]any{"action": "configure", "config": map[string]any{
		"studioAuto": true, "customProfiles": map[string]any{
			"LED Mini Spider 15CH Show": loadProfileFile(t, "../../profiles/mini-spider-show-15ch.json"),
			"BEKBOES DW-8BLL 18CH":      original,
		},
	}}); err == nil || studioOwnsLights(f.Config) {
		t.Fatal("profile name alone must not establish a verified channel layout")
	}
}

func TestStudioAutoHandlesMeasuredZeroWidthWithProtectedOutputs(t *testing.T) {
	t.Run("outside the verified working windows holds", func(t *testing.T) {
		checkStudioAutoFromPriorPose(t, false)
	})
	t.Run("confirmed centered prior still moves", func(t *testing.T) {
		checkStudioAutoFromPriorPose(t, true)
	})
}

func checkStudioAutoFromPriorPose(t *testing.T, centered bool) {
	t.Helper()
	old, auto := scoredFeature(t), scoredFeature(t)
	for _, f := range []*Feature{old, auto} {
		configureStudioAutoTest(t, f, stationaryOperatorSettings())
		f.Config["showLasers"], f.Config["showYellowStrobe"] = false, false // previous live measured optic bytes were zero
	}
	configureStudioAutoTest(t, auto, map[string]any{"studioAuto": true})
	// A previously sent zero-width frame is the seed. A parked pose far
	// outside the current working window must not be automatically dragged
	// across unverified positions. A confirmed nearby pose still gets cues.
	oldFrame := scoreRender(old, 0, scoreSample(.72, .58, 1))
	prior := bytes.Clone(oldFrame)
	if centered {
		prior[0], prior[1], prior[15], prior[16] = 128, 128, 128, 128
	}
	patch, _ := objects(auto.Config["patch"])
	auto.lastOutputSignature = patchSignature(patch)
	auto.lastOutputFrames = map[int][]byte{1: prior}
	auto.seedShowMotors()
	auto.Running = true // gate only: neither sendAll nor Start is part of Render
	axes := []int{0, 1, 15, 16, 19, 20}
	mins, maxs := [6]int{255, 255, 255, 255, 255, 255}, [6]int{}
	var previous map[[2]int]showPos
	// 20 s: BEKBOES moves one channel per cue and holds >= 8 beats, so its
	// third channel (A017) needs more than the former 12 s window.
	for i := 0; i <= 600; i++ {
		tm := float64(i) / frameRate
		if i%12 == 0 {
			auto.clock.update(tm, tm, 120, clockSample{deck: 1, sourceOrigin: "local", sourceID: "offline-a", playing: true, bpm: 128.001, beat: math.Mod(tm*128.001/60, 4), position: math.NaN()})
		}
		hit := 0.
		if i%14 == 0 {
			hit = 1
		}
		sample := scoreSample(.72, .58, hit)
		a, b := scoreRender(old, i, sample), scoreRender(auto, i, sample)
		if a[0] != 38 || a[1] != 38 || a[15] != 38 || a[16] != 38 || a[19] != 127 || a[20] != 127 { // half-heads never enter rotation (128+)
			t.Fatalf("the old zero-width symptom wasn't reproduced: %v", a[:33])
		}
		checkStudioAutoProtected(t, b, i)
		if b[15] > 235 || b[19] > 127 || b[20] > 127 {
			t.Fatalf("safety rail at frame %d: %v", i, b[:33])
		}
		for j, axis := range axes {
			mins[j], maxs[j] = min(mins[j], int(b[axis])), max(maxs[j], int(b[axis]))
			want := prior[axis]
			if axis == 19 || axis == 20 {
				want = min(want, bekPanelPositionMax) // Auto leaves the rotation branch
			}
			if (i == 0 || (!centered && j < 4)) && want != b[axis] {
				t.Fatalf("seed jump on A%03d: %d→%d", axis+1, prior[axis], b[axis])
			}
		}
		if i == 120 {
			t.Logf("4 s movement A001/002/016/017/020/021: %v–%v, prior static [38 38 38 38 128 128]", mins, maxs)
			// BEKBOES now moves ONE channel per accepted cue (A016, A020,
			// A017, A021), so the half-heads are checked over the full run.
		}
		nowPositions := make(map[[2]int]showPos, 2)
		for _, fx := range patch {
			key := showKey(fx)
			p := auto.perf.pos[key]
			speed := 45.0
			if pyStr(fx["profile"]) == "BEKBOES DW-8BLL 18CH" {
				speed = 32
			}
			oldP := previous[key]
			for _, row := range [][3]float64{{p.panV / 256, oldP.panV / 256, speed}, {p.tiltV / 256, oldP.tiltV / 256, speed}, {p.panelPanV, oldP.panelPanV, 20}, {p.panelTiltV, oldP.panelTiltV, 20}} {
				if math.Abs(row[0]) > row[2]+1e-8 || math.Abs(row[0]-row[1]) > 3*row[2]/frameRate+1e-8 {
					t.Fatalf("velocity/acceleration escaped at %d %v: %v", i, key, row)
				}
			}
			nowPositions[key] = p
		}
		previous = nowPositions
	}
	t.Logf("20 s coarse window: %v–%v", mins, maxs)
	if maxs[4]-mins[4] < 8 {
		t.Fatalf("A020 only moved %d coarse counts in 20 seconds", maxs[4]-mins[4])
	}
	if centered {
		for j, axis := range axes[:4] {
			if maxs[j]-mins[j] < 8 {
				t.Fatalf("A%03d only moved %d coarse counts from its confirmed position", axis+1, maxs[j]-mins[j])
			}
		}
	}
	if len(auto.Routes) != 0 || auto.sequence != 0 {
		t.Fatal("render must not send")
	}
}

func TestStudioAutoCapPauseDropoutAndBlackoutHold(t *testing.T) {
	f := scoredFeature(t)
	configureStudioAutoTest(t, f, map[string]any{"studioAuto": true, "intensity": 20.0})
	f.Running = true
	patch, _ := objects(f.Config["patch"])
	var last []byte
	for i := 0; i <= 120; i++ {
		last = scoreRender(f, i, scoreSample(.82, .64, float64(i%15/14)))
		if last[2] > 20 || last[21] > 20 {
			t.Fatalf("ceiling leaked at %d: %d/%d", i, last[2], last[21])
		}
	}
	if last[2] < 1 || last[21] < 1 {
		t.Fatal("nonzero cap should still render the audible look")
	}
	// Mock a fresh paused real deck (no inference of phase or playing).
	f.clock.update(4.01, 4.01, 120, clockSample{deck: 1, sourceOrigin: "local", bpm: 128, playing: false, position: math.NaN()})
	quiet := scoreRender(f, 121, scoreSample(.82, .64, 1))
	for _, j := range []int{0, 1, 15, 16, 19, 20} {
		if quiet[j] != last[j] {
			t.Fatalf("paused axis A%03d moved", j+1)
		}
	}
	if quiet[2] != 0 || quiet[21] != 0 {
		t.Fatal("paused deck does not keep loud look")
	}
	f.clock.toManual(4.04, 120)
	f.audio.publish(scoreSample(.82, .64, 1), time.Now().Add(-400*time.Millisecond), f.audio.generation)
	stale := f.Render(4.05)[1]
	if !bytes.Equal(quiet, stale) {
		t.Fatal("stale sound should remain dark and hold")
	}
	configureStudioAutoTest(t, f, map[string]any{"intensity": 0.0})
	zero := scoreRender(f, 123, scoreSample(.9, .72, 1))
	if zero[2] != 0 || zero[21] != 0 {
		t.Fatal("master zero must remain dark even with a real onset")
	}
	f.lastOutputSignature = patchSignature(patch)
	f.lastOutputFrames = map[int][]byte{1: bytes.Clone(last)}
	f.Blackout() // in-memory frame construction, no routes/adapters
	stopped := f.frames[1]
	for _, j := range []int{0, 1, 15, 16, 19, 20} {
		if stopped[j] != last[j] {
			t.Fatalf("blackout did not hold A%03d", j+1)
		}
	}
	if f.Running || stopped[2] != 0 || stopped[21] != 0 {
		t.Fatal("blackout remains globally obedient")
	}
	checkStudioAutoProtected(t, stopped, 124)
}

func TestStudioAutoRetainsExplicitBekboesPark(t *testing.T) {
	f := scoredFeature(t)
	patch, _ := objects(f.Config["patch"])
	patch[1]["motionEnabled"], patch[1]["parkPan"], patch[1]["parkTilt"], patch[1]["parkPanelPan"], patch[1]["parkPanelTilt"] = false, 49.0, 50.0, 113.0, 127.0
	configureStudioAutoTest(t, f, map[string]any{"studioAuto": true, "patch": f.Config["patch"]})
	for i := 0; i <= 150; i++ {
		frame := scoreRender(f, i, scoreSample(.8, .6, float64(i%15/14)))
		if frame[15] != 49 || frame[16] != 50 || frame[19] != 113 || frame[20] != 127 {
			t.Fatalf("unarmed head drift: %v", frame[15:21])
		}
	}
}
