package dmxstudio

import (
	"fmt"
	"math"
	"testing"
)

func TestStudioLEDPunchMusicalBankRotation(t *testing.T) {
	const seconds = 48
	for _, bpm := range []float64{85, 128, 174} {
		t.Run(fmt.Sprint(bpm), func(t *testing.T) {
			clock := studioLEDPunchClock{1, "local", "offline-rotation"}
			p := studioLEDPunchState{banks: 0b1011} // skip the absent second Spider bank
			order := [...]int{0, 1, 3}
			beats := -1
			hits, audible := 0, 0
			lastStart, lastBeat := -1.0, -1.0
			lastHitTick := -1
			for i := 0; i < seconds*int(frameRate); i++ {
				now := float64(i) / frameRate
				phase := now * bpm / 60
				beat := int(phase)
				atBeat := beat != beats
				beats = beat
				section := "groove"
				switch {
				case now >= 32:
					section = "drop"
				case now >= 16:
					section = "build"
				}
				// First bars are a sustained signal with a tempo grid but no attacks.
				onset := now >= 4 && atBeat
				cue := p.tick(now, phase, clock, true, onset, atBeat && beat%4 == 0, section)
				if p.active && p.start == now {
					if !onset || cue.amount != 0 || cue.bank != order[hits%len(order)] {
						t.Fatalf("t=%.3f onset=%t start=%+v wanted bank=%d", now, onset, cue, order[hits%len(order)])
					}
					if hits > 0 && (now-lastStart+1e-9 < ledPunchGap || phase-lastBeat+1e-9 < ledPunchBeats) {
						t.Fatalf("t=%.3f gap=(%.3fs, %.3f beats)", now, now-lastStart, phase-lastBeat)
					}
					lastStart, lastBeat, lastHitTick = now, phase, i
					hits++
				}
				if cue.amount > 1 || cue.amount < 0 {
					t.Fatalf("unbounded envelope: %+v", cue)
				}
				ageTicks := i - lastHitTick
				if lastHitTick >= 0 && ageTicks >= 1 && ageTicks <= 4 {
					if cue.amount <= 0 {
						t.Fatalf("missing pulse at %d frames after onset", ageTicks)
					}
					if ageTicks <= 2 && math.Abs(cue.amount-1) > 1e-9 {
						t.Fatalf("plateau should reach 1: %+v", cue)
					}
				}
				if cue.amount > 1e-9 {
					audible++
					if lastHitTick < 0 || ageTicks < 1 || ageTicks > 4 {
						t.Fatalf("pulse strayed beyond its single hit: %+v at %d", cue, ageTicks)
					}
					if cue.forBank(scoreSpider, 0)+cue.forBank(scoreHead, 0)+cue.forBank(scoreHead, 1) != cue.amount ||
						cue.forBank(scoreSpider, 1) != 0 || cue.forBank(scoreOther, 0) != 0 {
						t.Fatalf("more than one bank or phantom fixture was selected: %+v", cue)
					}
				}
			}
			if hits < 8 || audible != hits*4 {
				t.Fatalf("made %d confirmed separate hits, %d bright frames", hits, audible)
			}
			t.Logf("%d spaced, single-bank hits in %ds, 4 bright frames each", hits, seconds)
		})
	}
}

func TestStudioLEDPunchCancelsOnLostEvidence(t *testing.T) {
	var cases = []struct {
		name   string
		damage func(*Feature, *showFrame, map[string]any)
	}{
		{"stopped", func(f *Feature, _ *showFrame, _ map[string]any) { f.Running = false }},
		{"blackout-invalidates-output", func(f *Feature, _ *showFrame, _ map[string]any) { f.lastOutputAt = -1 }},
		{"stale-dmx-route", func(f *Feature, _ *showFrame, _ map[string]any) { f.lastOutputAt -= ledPunchFrame }},
		{"different-patch", func(f *Feature, _ *showFrame, _ map[string]any) { f.lastOutputSignature = "old-patch" }},
		{"stale-clock", func(f *Feature, _ *showFrame, _ map[string]any) { f.clock.updated -= ledPunchClockAge }},
		{"clock-future", func(f *Feature, _ *showFrame, _ map[string]any) { f.clock.updated += 9 }},
		{"stopped-deck", func(f *Feature, _ *showFrame, _ map[string]any) { f.clock.playing = false }},
		{"no-deck-timer", func(f *Feature, _ *showFrame, _ map[string]any) { f.clock.deck = 0 }},
		{"panel-not-native-clock", func(f *Feature, _ *showFrame, _ map[string]any) { f.clock.sourceOrigin = "panel" }},
		{"other-deck-re-arms", func(f *Feature, _ *showFrame, _ map[string]any) { f.clock.sourceID += "-changed" }},
		{"invalid-clock", func(f *Feature, _ *showFrame, _ map[string]any) { f.clock.bpm = math.NaN() }},
		{"silence", func(_ *Feature, fr *showFrame, _ map[string]any) { fr.energy = .10 }},
		{"untrusted-audio", func(_ *Feature, fr *showFrame, _ map[string]any) { fr.fresh = false }},
		{"no-music", func(_ *Feature, fr *showFrame, _ map[string]any) { fr.music = false }},
		{"break", func(_ *Feature, fr *showFrame, _ map[string]any) { fr.cue.section = "break" }},
		{"opt-off", func(_ *Feature, _ *showFrame, c map[string]any) { c["showLEDStrobe"] = false }},
		{"zero-amount", func(_ *Feature, _ *showFrame, c map[string]any) { c["showAccent"] = 0.0 }},
		{"non-studio", func(_ *Feature, _ *showFrame, c map[string]any) { c["studioAuto"] = false }},
		{"balanced", func(_ *Feature, fr *showFrame, _ map[string]any) { fr.style = "balanced" }},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := &Feature{perf: newShowEngine(), Running: true}
			f.perf.signature, f.lastOutputSignature = "same-patch", "same-patch"
			f.clock.deck, f.clock.sourceOrigin, f.clock.sourceID, f.clock.playing, f.clock.bpm = 1, "local", "source-a", true, 120
			f.perf.ledPunch.banks = 0b0011
			cfg := map[string]any{"studioAuto": true, "showLEDStrobe": true, "showAccent": .70}
			fr := &showFrame{style: "energetic", energy: .56, music: true, fresh: true}
			fr.cue.section = "drop"
			for i := 0; i <= 30; i++ {
				now := float64(i) / frameRate
				f.lastOutputAt, f.clock.updated = max(0, now-.01), max(0, now-.01)
				fr.cue.studioOnset = i == 30
				f.studioLEDPunchFrame(fr, cfg, now*2, now)
			}
			if !f.perf.ledPunch.active {
				t.Fatal("setup did not trigger")
			}
			const now = 1.03
			f.lastOutputAt, f.clock.updated = max(0, now-.01), max(0, now-.01)
			tc.damage(f, fr, cfg)
			got := f.studioLEDPunchFrame(fr, cfg, now*2, now)
			if got.amount > 0 || f.perf.ledPunch.active {
				t.Fatalf("%s did not cancel the in-flight pulse: %+v", tc.name, got)
			}
			f.Running, f.lastOutputSignature = true, f.perf.signature
			f.clock.deck, f.clock.sourceOrigin, f.clock.sourceID, f.clock.playing, f.clock.bpm = 1, "local", "source-a", true, 120
			cfg = map[string]any{"studioAuto": true, "showLEDStrobe": true, "showAccent": .70}
			fr.style, fr.energy, fr.fresh, fr.music, fr.cue.section, fr.cue.studioOnset = "energetic", .56, true, true, "drop", true
			f.lastOutputAt, f.clock.updated = now, now
			if got := f.studioLEDPunchFrame(fr, cfg, (now+.03)*2, now+.03); got.amount > 0 || f.perf.ledPunch.active {
				t.Fatal("recovering inside the last hit must not replay it")
			}
		})
	}
}

func TestStudioLEDPunchRenderKeepsExactProtectedBytes(t *testing.T) {
	for _, bpm := range []float64{85, 128, 174} {
		t.Run(fmt.Sprint(bpm), func(t *testing.T) {
			off, on := ledPunchTraceFeature(t, true, "energetic", false), ledPunchTraceFeature(t, true, "energetic", true)
			maxLift := [2]int{}
			starts, litFrames := 0, 0
			var isolatedPairs uint8
			drove := 0
			for i := 0; i < 60*int(frameRate); i++ {
				a := ledPunchTraceFrame(off, i, bpm)
				b := ledPunchTraceFrame(on, i, bpm)
				if len(a) != 512 || len(b) != 512 {
					t.Fatalf("wrong frame width: %d %d", len(a), len(b))
				}
				// The Spider beat strobe owns A005..A012 while it runs; this
				// test checks the separate punch voice everywhere else.
				driving := on.perf.spiderDrive.section != ""
				if driving {
					drove++
				}
				for j := range a {
					if on.perf.spiderDrive.cut && on.perf.spiderDrive.section == "drop" && b[21] == 0 && j >= 23 && j <= 26 {
						if b[j] != 0 {
							t.Fatal("RGBW leaked during cut", i, j)
						}
						continue
					}
					if !ledPunchTraceOrdinary(j+1) && a[j] != b[j] {
						t.Fatalf("t=%d: non-ordinary A%03d changed %d → %d", i, j+1, a[j], b[j])
					}
					// Spider LEDs A005..A012 may dip below base: in build/drop the
					// owner-requested beat strobe (studio_spider_drive.go) is made
					// of those ordinary dimmers. Everything else only lifts.
					spiderLED := driving && j+1 >= 5 && j+1 <= 12
					dropMaster := on.perf.spiderDrive.section == "drop" && (j == 2 || j == 21)
					if ledPunchTraceOrdinary(j+1) && !dropMaster && !spiderLED && b[j] < a[j] {
						t.Fatalf("t=%d: accent cut base A%03d %d → %d", i, j+1, a[j], b[j])
					}
				}
				if on.perf.spiderDrive.section == "drop" {
					if b[2] < 200 || b[21] < 20 && !(b[21] == 0 && on.perf.spiderDrive.cut) {
						t.Fatalf("drop master outside limits: %d %d", b[2], b[21])
					}
					continue
				}
				spiderLift := int(b[2]) - int(a[2])
				bekLift := int(b[21]) - int(a[21])
				if (spiderLift > 0 && bekLift > 0) || b[2] > 255 || b[21] > 255 {
					t.Fatalf("t=%d: mixed family hit or cap violation: gain=(%d,%d) output=(%d,%d)", i, spiderLift, bekLift, b[2], b[21])
				}
				maxLift[0], maxLift[1] = max(maxLift[0], spiderLift), max(maxLift[1], bekLift)
				n := 0
				for j := 4; j <= 11 && !driving; j++ {
					if b[j] != a[j] {
						n++
						isolatedPairs |= 1 << ((j - 4) % 4)
					}
				}
				if n > 2 || (n > 0 && bekLift > 0) {
					t.Fatalf("t=%d: changed %d Spider slots with BEK lift %d", i, n, bekLift)
				}
				if on.perf.ledPunch.active && on.perf.ledPunch.start == float64(i)/frameRate {
					starts++
				}
				if spiderLift > 0 || bekLift > 0 || n > 0 {
					litFrames++
					if i >= 840 && i <= 959 || i >= 1260 && i <= 1349 {
						t.Fatal("lift while source is silent or clock is stale")
					}
				}
			}
			if maxLift[0] < 25 || maxLift[1] < 25 || starts < 8 || litFrames > starts*4 || drove == 0 && isolatedPairs != 0b1111 {
				t.Fatalf("not enough useful spaced variation: peak=%v, hits=%d, bright=%d, pairs=%04b", maxLift, starts, litFrames, isolatedPairs)
			}
			t.Logf("Spider/BEK peak gain=%v DMX counts, %d accents in 60s, %d highlighted frames, %d frames under the Spider beat drive", maxLift, starts, litFrames, drove)
		})
	}
}
