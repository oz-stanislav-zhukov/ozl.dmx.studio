package dmxstudio

import (
	"math"
	"testing"
	"time"
)

func TestSustainedSingleTrackAccentsAreMusicalNotTrackChangeTriggered(t *testing.T) {
	legacy, auto, base := scoredFeature(t), scoredFeature(t), scoredFeature(t)
	for _, f := range []*Feature{legacy, auto, base} {
		configureStudioAutoTest(t, f, map[string]any{
			"showStyle": "balanced", "showLEDStrobe": true, "intensity": 180.0,
			"showAccent": .65, "showLasers": true, "showYellowStrobe": true, "showYellowSpeed": 201.0,
		})
	}
	// 0.2026-12-19: Studio honors the owner's optical toggles; protection is
	// checked with lasers/yellow off as the owner leaves them by default.
	configureStudioAutoTest(t, auto, map[string]any{"studioAuto": true, "showLasers": false, "showYellowStrobe": false})
	configureStudioAutoTest(t, base, map[string]any{"studioAuto": true, "showLEDStrobe": false, "showLasers": false, "showYellowStrobe": false})
	legacy.Running, auto.Running, base.Running = true, true, true // local renderer gates only; no routes
	// Case reproduced without metadata or deck handoffs: quiet entry, early
	// drop, twenty-plus seconds of continuous groove, late in-track buildup
	// and drop, another quiet break/drop, then a tap disconnect.
	type counts struct{ gates, yellow, soft, onsets, drop int }
	windows := [6]counts{}
	const bpm = 128.0
	lastBeat := -1.0
	for i := 0; i < 60*int(frameRate); i++ {
		sec := float64(i) / frameRate
		beat := sec * bpm / 60
		kick := math.Floor(beat) != lastBeat
		lastBeat = math.Floor(beat)
		level, bass, w := .67, .55, 1
		switch {
		case sec < 2:
			level, bass, w = 0, 0, 0
		case sec < 6.5:
			level, bass, w = .82, .74, 0
		case sec < 28:
		case sec < 34:
			// An audible drumless/rising break within the same track.
			level, bass, w = .16+(sec-28)*.048, .06, 2
			kick = false
		case sec < 39:
			level, bass, w = .89, .80, 2
		case sec < 42:
			level, bass, w = .015, .01, 3
		case sec < 48:
			level, bass, w = .84, .73, 4
		case sec < 56:
			level, bass, w = .61, .51, 1
		default:
			level, bass, w = 0, 0, 5
		}
		hit := 0.
		if kick && bass > .2 {
			hit, windows[w].onsets = 1, windows[w].onsets+1
		}
		sample := scoreSample(level, bass, hit)
		if w == 5 {
			sample.Available, sample.State = false, "unavailable"
		}
		var frame [3][]byte
		for j, f := range []*Feature{legacy, auto, base} {
			// Same clock source and monotonic playback throughout, even when
			// only its audio is quiet or its tap fails.
			if i%10 == 0 {
				f.clock.update(sec, sec, 120, clockSample{deck: 1, sourceOrigin: "local", sourceID: "continuous-track", playing: true, bpm: bpm, beat: math.Mod(beat, 4), position: sec * 1000})
			}
			f.audio.publish(sample, time.Now(), f.audio.generation)
			frame[j] = f.Render(sec)[1]
		}
		checkStudioAutoProtected(t, frame[1], i)
		optics := frame[0][27] != 0 || frame[0][28] != 0 || frame[0][29] != 0 || frame[0][30] != 0
		if optics {
			windows[w].gates++
		}
		if frame[0][31] != 0 {
			windows[w].yellow++
		}
		if frame[0][22] != 0 {
			t.Fatal("generic hardware strobe byte is reserved")
		}
		delta := int(frame[1][21]) - int(frame[2][21])
		if delta > 0 {
			windows[w].soft++
		}
		if delta < 0 || delta > 17 {
			t.Fatalf("unexpected soft LED difference %d at frame %d", delta, i)
		}
		if auto.perf.directorState.Stage == "drop" {
			windows[w].drop++
		}
		if !sample.Available {
			for _, j := range []int{2, 21, 27, 28, 29, 30, 31} {
				if frame[0][j] != 0 || frame[1][j] != 0 {
					t.Fatalf("dropout active A%03d", j+1)
				}
			}
		}
	}
	t.Logf("window counters (legacy laser frames, yellow frames, Auto soft LED frames, onsets, musical drop frames): %+v", windows)
	if windows[0].yellow == 0 || windows[4].yellow == 0 || windows[4].gates == 0 {
		t.Fatal("expected the inherited bounded contrast gate to reacquire on a real late quiet-to-strong change")
	}
	if windows[1].onsets < 40 || windows[1].gates > 4 || windows[1].yellow > 8 || windows[5].yellow != 0 {
		t.Fatal("strobe/laser must not keep pulsing in mere steady groove or after a dropout")
	}
	if windows[2].soft == 0 || windows[4].soft == 0 || windows[3].soft != 0 || windows[5].soft != 0 {
		t.Fatal("gentle LED score must persist on supported chapters, not illuminate quiet or lost input")
	}
	if len(legacy.Routes)+len(auto.Routes)+len(base.Routes) != 0 ||
		legacy.sequence+auto.sequence+base.sequence != 0 {
		t.Fatal("synthetic comparison should never send")
	}
}
