package dmxstudio

import (
	"math"
	"reflect"
	"testing"
)

func TestStudioHonorsVisualStyleAndReportsAppliedSafetyCeiling(t *testing.T) {
	f := scoredFeature(t)
	configureStudioAutoTest(t, f, map[string]any{
		"studioAuto": true, "showStyle": "energetic", "intensity": 255.0, "showLasers": true, "showYellowStrobe": true,
	})
	c := studioRenderConfig(f.Config)
	status := f.statusLocked()["studioAutoV1"].(map[string]any)
	if c["showStyle"] != "energetic" || status["showStyle"] != "energetic" || status["motionStyle"] != "balanced" ||
		status["masterRequested"] != 255.0 || status["masterLimit"] != 255.0 || status["masterCap"] != 255.0 {
		t.Fatalf("stored != applied: c=%+v status=%+v", c["showStyle"], status)
	}
	// Owner 2026-12-19: Studio honors the owner's own optical toggles.
	if c["showLasers"] != true || c["showYellowStrobe"] != true || f.Config["showLasers"] != true {
		t.Fatal("Studio must pass the owner's stored optical toggles through unchanged")
	}
	if f.Running || len(f.Routes) != 0 || f.midiRunning {
		t.Fatal("configuration opened an output")
	}
	for _, tc := range []struct {
		stored, effective string
		master            float64
	}{{"ambient", "ambient", 83}, {"balanced", "balanced", 140}, {"manual", "balanced", 0}} {
		configureStudioAutoTest(t, f, map[string]any{"showStyle": tc.stored, "intensity": tc.master})
		raw := f.Config
		c := studioRenderConfig(raw)
		if c["showStyle"] != tc.effective || c["intensity"] != tc.master || raw["showStyle"] != tc.stored ||
			studioMotionStyle(c, tc.stored) != "balanced" {
			t.Fatalf("style ownership mismatch: case=%+v effective=%+v", tc, c)
		}
	}
}

func TestStudioHueIsMusicalNotWallClockOrOpening(t *testing.T) {
	var r liveResponse
	fr := showFrame{dt: 1 / frameRate}
	a := scoreSample(.5, .4, 0)
	r.update(&fr, a)
	initial := r.hue
	for i := 0; i < 2000; i++ {
		fr.cue.downbeat = i%5 == 0
		r.update(&fr, a)
		if r.hue != initial || r.mix != 1 {
			t.Fatal("clock changed a held chord")
		}
	}
	fr.cue.onset = true
	r.update(&fr, a)
	if r.hue == initial || r.mix >= 1 {
		t.Fatal("attack did not start a fade")
	}
}

func TestStudioMotionReasonDoesNotTurnParkIntoPermission(t *testing.T) {
	f := scoredFeature(t)
	patch, _ := objects(f.Config["patch"])
	patch[1]["motionEnabled"] = false
	park := [4]int{133, 135, 123, 121}
	for i, field := range []string{"parkPan", "parkTilt", "parkPanelPan", "parkPanelTilt"} {
		patch[1][field] = float64(park[i])
	}
	configureStudioAutoTest(t, f, map[string]any{"studioAuto": true, "showStyle": "energetic"})
	f.frames = f.Render(0)
	spec, ok := f.fixtureManualSpec(patch[1])
	if !ok {
		t.Fatal("reference fixture is not the prepared patch")
	}
	info := f.studioMotionReport(patch[1], spec, "music")
	if info["outputRunning"] != false || info["headFrameSource"] != "fixture_park" || info["wholeHeadDirectVerified"] != true ||
		!reflect.DeepEqual(info["panelPositionControl"], map[string]string{"panelPan": "no_reviewed_axis_map", "panelTilt": "no_reviewed_axis_map"}) {
		t.Fatalf("wrong stopped mapping diagnostic %+v", info)
	}
	bytes := f.frames[1]
	got := [4]int{int(bytes[15]), int(bytes[16]), int(bytes[19]), int(bytes[20])}
	if got != park {
		t.Fatalf("report or lighting changed parked bytes: %v vs %v", got, park)
	}
}

func TestStudioEnergeticContinuesAfterOpening(t *testing.T) {
	for _, bpm := range []float64{85, 128, 174} {
		energetic, held, balanced := scoredFeature(t), scoredFeature(t), scoredFeature(t)
		for idx, f := range []*Feature{energetic, held, balanced} {
			style := []string{"energetic", "energetic", "balanced"}[idx]
			configureStudioAutoTest(t, f, map[string]any{
				"studioAuto": true, "showStyle": style, "showAccent": .65, "intensity": 255.0,
				"showLasers": true, "showYellowStrobe": true, "showLEDStrobe": true,
			})
		}
		lit := [3]map[int]int{make(map[int]int), make(map[int]int), make(map[int]int)}
		var span [3][2]int
		for i := range span {
			span[i][0] = 255
		}
		for i := 0; i < 48*int(frameRate); i++ {
			ts := float64(i) / frameRate
			p := ts*bpm/60 - math.Floor(ts*bpm/60)
			hit := .22
			if p < .13 {
				hit = .91
			}
			var frame [3][]byte
			for idx, f := range []*Feature{energetic, held, balanced} {
				if i%8 == 0 {
					f.clock.update(ts, ts, 120, clockSample{
						deck: 2, sourceOrigin: "local", sourceID: "same-room-test", playing: true,
						bpm: bpm, beat: math.Mod(ts*bpm/60, 4), position: ts * 1000,
					})
				}
				s := scoreSample(.50, .43, hit)
				s.High = .26
				if idx == 1 {
					s.Hit = .22
				}
				frame[idx] = scoreRender(f, i, s)
				data := frame[idx]
				checkStudioAutoProtected(t, data, i)
				if data[2] > 180 || data[21] > 180 || data[15] > 235 {
					t.Fatal("old master/mechanical rail escaped")
				}
				if data[23] > 0 && data[24] > 0 && data[25] > 0 {
					t.Fatal("all RGB primaries active in the same look")
				}
				if ts >= 20 {
					k := 0
					for j := 1; j < 3; j++ {
						if data[23+j] > data[23+k] {
							k = j
						}
					}
					lit[idx][k]++
					span[idx] = [2]int{min(span[idx][0], int(data[21])), max(span[idx][1], int(data[21]))}
				}
			}
			// Energetic uses the full BEK position ranges. The Spider
			// still follows the same motion under both visual styles.
			for _, slot := range []int{1, 2} {
				if frame[0][slot-1] != frame[2][slot-1] {
					t.Fatalf("style changed Spider motion at %.3f", ts)
				}
			}
			for _, data := range frame {
				if data[15] > 235 || data[19] > 127 || data[20] > 127 {
					t.Fatal("position outside BEK range")
				}
			}
		}
		t.Logf("%.0f BPM steady same-track RGB dominance=%v (held=%v, balanced=%v) dimmer bounds=%v", bpm, lit[0], lit[1], lit[2], span)
		if len(lit[0]) < 3 || len(lit[1]) != 1 || span[0][1]-span[0][0] < 24 || span[0][1]-span[0][0] <= span[2][1]-span[2][0] || span[1][0] != span[1][1] {
			t.Fatalf("late groove did not improve without clock-only animation: RGB=%v bounds=%v", lit, span)
		}
	}
}

func TestStudioBEKSingleLens(t *testing.T) {
	for _, soft := range []bool{true, false} {
		fr := showFrame{fresh: true, dt: 1 / frameRate, white: 190, style: "energetic"}
		fr.look = phraseLook{section: "drop"}
		if soft {
			fr.look = phraseLook{section: "break", soft: true}
		}
		fr.cue.section = fr.look.section
		seen := map[[4]int]bool{}
		out := map[string]int{}
		for i := 0; i < 120*int(frameRate); i++ {
			fr.cue.onset = !soft && i%8 == 0
			old := fr.response.hue
			fr.response.update(&fr, scoreSample(.5, .4, 0))
			fr.scoreLight(studioAutoControls, out, scoreHead, 0, false)
			color := [4]int{out["red"], out["green"], out["blue"], out["white"]}
			if color[0]*color[1]*color[2] != 0 || color[3] > 0 && color[0]+color[1]+color[2] > 0 {
				t.Fatalf("mixed beam %v", color)
			}
			if fr.cue.onset && i > 0 && (fr.response.hue == old || fr.response.mix != 1) {
				t.Fatal("missed attack")
			}
			if fr.response.mix == 1 {
				seen[color] = true
			}
		}
		if len(seen) != 6 || !seen[[4]int{0, 0, 0, 190}] {
			t.Fatalf("soft=%t colors=%v", soft, seen)
		}
	}
}
