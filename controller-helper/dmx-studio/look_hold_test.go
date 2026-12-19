package dmxstudio

import (
	"slices"
	"testing"
	"time"
)

func TestHeldLookPlaysOnlyTheChosenLight(t *testing.T) {
	f := showFeature(t)
	configureStudioAutoTest(t, f, map[string]any{"studioAuto": true, "showStyle": "energetic", "showProgram": "music",
		"musicMode": "hybrid", "showAccent": 1., "intensity": 200.})
	f.Running = true
	now := 0.
	run := func(seconds float64, sound bool) (low, high [8]byte, dark bool) {
		for i := range low {
			low[i] = 255
		}
		for end := now + seconds; now < end; now += 1 / frameRate {
			if sound {
				hit := 0.
				if int(now*frameRate)%15 == 0 {
					hit = 1
				}
				f.audio.publish(scoreSample(.6, .5, hit), time.Now(), f.audio.generation)
			} else {
				f.audio.publish(audioSnapshot{}, time.Now(), f.audio.generation)
			}
			f.frames = f.Render(now)
			b := f.frames[1]
			dark = dark || b[2] == 0
			for i := range low {
				low[i], high[i] = min(low[i], b[4+i]), max(high[i], b[4+i])
			}
		}
		return
	}
	look := func(value any) error {
		request := manualRequest(f, "look", spiderManual, "", nil)
		request["look"] = value
		_, err := f.fixtureManualAction(request, now)
		return err
	}
	run(2, true)
	if look("drive") == nil {
		t.Fatal("the LED strobe needs its own opt-in")
	}
	if look("drop") == nil {
		t.Fatal("a BEK look was accepted for the Spider")
	}
	if err := look(lookWaveMatch); err != nil {
		t.Fatal(err)
	}
	run(1, false)
	low, high, dark := run(8, false)
	for i := range low {
		if low[i] > 10 || high[i] < 240 {
			t.Fatal("the wave must run without music too", low, high)
		}
	}
	if b := f.frames[1]; dark || b[4] != b[8] || b[5] != b[9] {
		t.Fatal("colour to colour means equal colours", b[2:12])
	}
	if err := look(lookWaveSame); err != nil {
		t.Fatal(err)
	}
	run(1, true)
	if b := f.frames[1]; b[4] != b[11] || b[5] != b[10] {
		t.Fatal("one way means equal heights", b[4:12])
	}
	// The same look reaches a Manual fixture through the channels left to the show.
	reply, err := f.fixtureManualAction(manualRequest(f, "takeover", spiderManual, "", nil), now)
	if err != nil {
		t.Fatal(err)
	}
	token := reply.(map[string]any)["leaseToken"].(string)
	all := map[string]any{"1": 200., "2": 40., "3": "auto"}
	for _, n := range []string{"5", "6", "7", "8", "9", "10", "11", "12"} {
		all[n] = "auto"
	}
	if _, err := f.fixtureManualAction(rawRequest(f, spiderManual, token, all), now); err != nil {
		t.Fatal(err)
	}
	low, high, _ = run(6, false)
	if b := f.frames[1]; b[0] != 200 || b[1] != 40 || low[0] > 10 || high[0] < 240 {
		t.Fatal("legs by hand, light by the look", b[:12], low, high)
	}
	if err := look(nil); err != nil || f.heldLook(map[string]any{"universe": 1., "address": 1., "profile": spiderShowProfile}) != nil {
		t.Fatal("the look was not let go", err)
	}
	if _, high, _ = run(3, false); slices.Max(high[:]) < 1 {
		t.Log("first frames may still carry the fading wave")
	}
	if err := look("calm"); err != nil {
		t.Fatal(err)
	}
	f.Blackout()
	if f.manual.looks != nil || look("calm") == nil {
		t.Fatal("a look must not outlive the output")
	}
}

func TestHeldBekLookDrivesRotation(t *testing.T) {
	f := showFeature(t)
	fr := &showFrame{studio: true, fresh: true, tune: tuning{}, trackRank: -1}
	f.Config["studioAuto"], f.Config["showStyle"], f.Config["showProgram"], f.Config["musicMode"] = true, "energetic", "music", "hybrid"
	patch, _ := objects(f.Config["patch"])
	for name, section := range map[string]string{"calm": "soft", "build": "build", "drop": "drop"} {
		f.manual.looks = map[manualFixture]*lookHold{headManual: {name: name}}
		if got := f.lookFrame(fr, patch[1]); got.driveSection() != section || got.look.soft != (name == "calm") {
			t.Fatal(name, got.driveSection(), got.look)
		}
		if f.lookFrame(fr, patch[0]) != fr || fr.section != "" {
			t.Fatal("another fixture was touched")
		}
	}
}
