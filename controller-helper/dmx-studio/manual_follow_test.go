package dmxstudio

import (
	"slices"
	"testing"
	"time"
)

func TestManualChannelsCanFollowTheShow(t *testing.T) {
	f := showFeature(t)
	configureStudioAutoTest(t, f, map[string]any{"studioAuto": true, "showStyle": "energetic", "showProgram": "music",
		"musicMode": "hybrid", "showAccent": 1., "intensity": 200., "showLasers": true})
	f.Running = true
	f.Routes = []route{{output: map[string]any{"universe": 1.0, "protocol": "ftdi"}, adapter: &capturedOutput{}}}
	now := 0.
	run := func(seconds float64, see func(b []byte)) {
		for end := now + seconds; now < end; now += 1 / frameRate {
			hit := 0.
			if int(now*frameRate)%15 == 0 {
				hit = 1
			}
			f.audio.publish(scoreSample(.6, .5, hit), time.Now(), f.audio.generation)
			f.frames = f.Render(now)
			confirmOutput(f, now)
			if see != nil {
				see(f.frames[1])
			}
		}
	}
	act := func(request map[string]any) error { _, err := f.fixtureManualAction(request, now); return err }
	moved := func(seconds float64, slots ...int) []bool {
		first, out := append([]byte(nil), f.frames[1]...), make([]bool, len(slots))
		run(seconds, func(b []byte) {
			for i, s := range slots {
				out[i] = out[i] || b[s] != first[s]
			}
		})
		return out
	}
	run(12, nil)
	patch, _ := objects(f.Config["patch"])
	if got := f.autoChannels(patch[1]); !slices.Equal(got, []int{1, 3, 5, 6, 7, 9, 10, 11, 12, 13, 14, 15, 16}) {
		t.Fatal("BEK channels of the show", got)
	}
	result, err := f.fixtureManualAction(manualRequest(f, "takeover", headManual, "", nil), now)
	if err != nil {
		t.Fatal(err)
	}
	head := result.(map[string]any)["leaseToken"].(string)
	run(1, nil)
	if got := moved(9, bekBase, bekBase+2, bekBase+4); slices.Contains(got, true) {
		t.Fatal("Manual alone must hold still", got)
	}
	if err := act(rawRequest(f, headManual, head, map[string]any{"2": "auto"})); err == nil {
		t.Fatal("the energetic show does not drive tilt")
	}
	before := f.frames[1][bekBase]
	if err := act(rawRequest(f, headManual, head, map[string]any{"1": "auto", "3": "auto", "5": "auto"})); err != nil {
		t.Fatal(err)
	}
	f.frames = f.Render(now)
	if d := int(f.frames[1][bekBase]) - int(before); d < -35 || d > 35 {
		t.Fatal("pan jumped to a hidden position", d)
	}
	if got := moved(9, bekBase, bekBase+2, bekBase+4, bekBase+5); !slices.Equal(got, []bool{true, true, true, false}) {
		t.Fatal("following channels", got)
	}
	if err := act(rawRequest(f, headManual, head, map[string]any{"1": nil, "3": nil, "5": nil})); err != nil {
		t.Fatal(err)
	}
	run(.1, nil)
	if f.frames[1][bekBase+2] != 0 || f.frames[1][bekBase+4] > 127 {
		t.Fatal("switching Auto off must stop the rotation", f.frames[1][bekBase:bekBase+6])
	}
	if got := moved(9, bekBase, bekBase+2, bekBase+4); slices.Contains(got, true) {
		t.Fatal("kept following", got)
	}
}

func TestSpiderWalksBackFromAFader(t *testing.T) {
	f := showFeature(t)
	configureStudioAutoTest(t, f, map[string]any{"studioAuto": true, "showStyle": "energetic", "showProgram": "music", "musicMode": "hybrid"})
	f.Running = true
	f.Routes = []route{{output: map[string]any{"universe": 1.0, "protocol": "ftdi"}, adapter: &capturedOutput{}}}
	now, last := 0., -1
	run := func(seconds float64, step int) {
		for end := now + seconds; now < end; now += 1 / frameRate {
			f.audio.publish(scoreSample(.6, .5, 0), time.Now(), f.audio.generation)
			f.frames = f.Render(now)
			confirmOutput(f, now)
			v := int(f.frames[1][0])
			if last >= 0 && step > 0 && (v-last > step || last-v > step) {
				t.Fatal("leg jumped", last, v)
			}
			last = v
		}
	}
	run(1, 0)
	result, err := f.fixtureManualAction(manualRequest(f, "takeover", spiderManual, "", nil), now)
	if err != nil {
		t.Fatal(err)
	}
	token := result.(map[string]any)["leaseToken"].(string)
	if _, err := f.fixtureManualAction(rawRequest(f, spiderManual, token, map[string]any{"1": 2.}), now); err != nil {
		t.Fatal(err)
	}
	run(1, 0)
	if _, err := f.fixtureManualAction(rawRequest(f, spiderManual, token, map[string]any{"1": "auto"}), now); err != nil {
		t.Fatal(err)
	}
	run(8, 6)
	if last < 20 {
		t.Fatal("leg stayed where the fader left it", last)
	}
}

// Stands in for a transport: the rendered frame counts as sent.
func confirmOutput(f *Feature, now float64) {
	patch, _ := objects(f.Config["patch"])
	f.lastOutputFrames, f.lastOutputAt, f.lastOutputSignature = f.frames, now, patchSignature(patch)
}
