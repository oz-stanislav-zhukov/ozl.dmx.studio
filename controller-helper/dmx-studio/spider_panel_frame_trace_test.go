package dmxstudio

import (
	"bytes"
	"math"
	"os"
	"testing"
	"time"
)

// One fixed rhythm through the real Render path (Studio Auto + Energetic,
// deck 1 playing at 130 BPM, BEKBOES motionEnabled) into an in-memory sink.
// No Start, no transport, no hardware. 60 s: groove, 6 s of lost audio, groove.
const traceBPM, traceSeconds = 130.0, 60
const staleFrom, staleTo = 30.0, 36.0

func renderFrameTrace(t *testing.T) [][]byte { return renderFrameTraceLED(t, false) }

func renderFrameTraceLED(t *testing.T, ledStrobe bool) [][]byte {
	t.Helper()
	f := showFeature(t)
	configureStudioAutoTest(t, f, map[string]any{
		"studioAuto": true, "showStyle": "energetic", "showProgram": "music", "musicMode": "hybrid",
		"showAccent": .8, "intensity": 255.0, "showLEDStrobe": ledStrobe, "showLasers": false, "showYellowStrobe": false,
	})
	patch, _ := objects(f.Config["patch"])
	patch[1]["motionEnabled"] = true
	sink := &capturedOutput{}
	f.Routes = []route{{output: map[string]any{"universe": 1.0, "protocol": "ftdi"}, adapter: sink}}
	f.Running = true
	f.audio.publish(scoreSample(.44, .30, 0), time.Now(), f.audio.generation)
	sentPositionFrame(t, f, 0)
	var out [][]byte
	for i := 1; i <= traceSeconds*int(frameRate); i++ {
		sec := float64(i) / frameRate
		s := deviceAuditSignal(f, i, traceBPM)
		if sec >= staleFrom && sec < staleTo {
			s = audioSnapshot{}
		}
		f.audio.publish(s, time.Now(), f.audio.generation)
		out = append(out, bytes.Clone(sentPositionFrame(t, f, sec)))
	}
	return out
}

func writeTrace(path string, frames [][]byte) error {
	return os.WriteFile(path, bytes.Join(frames, nil), 0o644)
}

func readTrace(t *testing.T, path string) [][]byte {
	raw, err := os.ReadFile(path)
	if err != nil || len(raw)%512 != 0 {
		t.Fatal("bad trace", path, err)
	}
	var out [][]byte
	for len(raw) > 0 {
		out, raw = append(out, raw[:512]), raw[512:]
	}
	return out
}

// Run in the unpatched tree with FRAME_TRACE_OUT=old.bin to capture the baseline.
func TestRecordSpiderPanelFrameTrace(t *testing.T) {
	path := os.Getenv("FRAME_TRACE_OUT")
	if path == "" {
		t.Skip("FRAME_TRACE_OUT not set")
	}
	if err := writeTrace(path, renderFrameTrace(t)); err != nil {
		t.Fatal(err)
	}
}

func minMax(frames [][]byte, slot int) (int, int, map[int]bool) {
	lo, hi, seen := 255, 0, map[int]bool{}
	for _, fr := range frames {
		v := int(fr[slot])
		lo, hi, seen[v] = min(lo, v), max(hi, v), true
	}
	return lo, hi, seen
}

// Final-byte invariants of the patch. Indexes are 0-based: A001=0, A016=15.
func TestStudioDirectFinalFrame(t *testing.T) {
	frames := renderFrameTrace(t)
	for i, fr := range frames {
		sec := float64(i+1) / frameRate
		stale := sec >= staleFrom && sec < staleTo
		protected := bytes.Clone(fr)
		protected[17] = 0 // A018 now owns rotation in this verified mode.
		checkStudioAutoProtected(t, protected, i)
		if fr[15] > 235 || fr[16] != frames[0][16] || fr[18] != 0 {
			t.Fatalf("position rail at %d: %v", i, fr[15:21])
		}
		if stale {
			if fr[17] != 0 || fr[19] > 127 || fr[20] > 127 {
				t.Fatal("rotation during dropout", i)
			}
			if !bytes.Equal(fr[:2], frames[i-1][:2]) || fr[15] != frames[i-1][15] {
				t.Fatal("stale position change", i)
			}
		} else if fr[17] == 0 || fr[19] < 128 || fr[20] < 128 || fr[19] == 191 || fr[20] == 191 {
			t.Fatal("missing speed", i, fr[15:21])
		}
	}
	for _, slot := range []int{0, 1, 15, 17, 19, 20} {
		lo, hi, seen := minMax(frames, slot)
		t.Logf("A%03d live range %d..%d", slot+1, lo, hi)
		if len(seen) < 5 || slot < 2 && (lo > 98 || hi < 158) {
			t.Fatalf("A%03d insufficient variation", slot+1)
		}
	}
}

func TestDirectTargetsAndVocalSmoothing(t *testing.T) {
	fr := showFrame{fresh: true, dt: 1 / frameRate, cue: scoreCue{section: "drop"}, response: liveResponse{bass: .6, body: .5, air: .35}}
	var axes [6]liveAxis
	var values [6]float64
	var moves [6]int
	for i := range values {
		values[i] = 128
	}
	for tick := 0; tick < 300; tick++ {
		fr.response.attack = tick%14 == 0
		fr.response.motion = fr.response.attack
		for id := range axes {
			v := axes[id].move(&fr, id, values[id], 128, 30)
			if v != values[id] {
				if v != axes[id].target || math.Abs(v-128) < 20 || math.Abs(v-128) > 30 {
					t.Fatal("interpolated or invalid target", id, v)
				}
				moves[id]++
			}
			values[id] = v
		}
	}
	for _, n := range moves {
		if n < 8 || n > 80 {
			t.Fatal("unexpected target cadence", moves)
		}
	}
	fr.cue.section = "break"
	fr.response.motion = false

	for i := range axes {
		v := axes[i].move(&fr, i, values[i], 128, 30)
		if i >= 2 && v != axes[i].target {
			t.Fatal("intermediate BEK vocal command", i, v)
		}
		if i < 2 && math.Abs(v-values[i]) > 3 {
			t.Fatal("vocal jump")
		}
	}
	t.Log("direct commands per axis in 10s", moves)
}

// Compare against the unpatched trace: FRAME_TRACE_OLD=old.bin.
func TestSpiderPanelOldVsNewFinalFrame(t *testing.T) {
	path := os.Getenv("FRAME_TRACE_OLD")
	if path == "" {
		t.Skip("FRAME_TRACE_OLD not set")
	}
	oldFrames, newFrames := readTrace(t, path), renderFrameTrace(t)
	if len(oldFrames) != len(newFrames) {
		t.Fatal("trace length differs")
	}
	changed := map[int]bool{0: true, 1: true, 15: true, 16: true, 19: true, 20: true} // A001 A002 A016 A017 A020 A021
	for i := range newFrames {
		for slot := range 512 {
			if !changed[slot] && oldFrames[i][slot] != newFrames[i][slot] {
				t.Fatalf("frame %d: A%03d changed %d -> %d outside the patch scope", i, slot+1, oldFrames[i][slot], newFrames[i][slot])
			}
		}
	}
	report := func(name string, frames [][]byte) {
		for _, slot := range []int{0, 1, 15, 16, 19, 20} {
			lo, hi, seen := minMax(frames, slot)
			t.Logf("%s A%03d %3d..%3d distinct=%d", name, slot+1, lo, hi, len(seen))
		}
	}
	report("old", oldFrames)
	report("new", newFrames)
	oLo, oHi, _ := minMax(oldFrames, 0)
	nLo, nHi, _ := minMax(newFrames, 0)
	if oHi-oLo > 16 || nHi-nLo < 50 {
		t.Fatalf("expected narrow old (%d..%d) and wide new (%d..%d) Spider span", oLo, oHi, nLo, nHi)
	}
	if _, hi, _ := minMax(oldFrames, 19); hi <= 127 {
		t.Log("note: old trace did not cross 128 on A020 in this rhythm")
	}
}

func abs(v int) int {
	if v < 0 {
		return -v
	}
	return v
}

func TestEnergeticBassFinalBytes(t *testing.T) {
	f := ledPunchTraceFeature(t, true, "energetic", true)
	f.Config["showAccent"] = 1.
	f.Config["showLasers"] = true
	f.Config["showYellowStrobe"] = true
	f.Config["showYellowSpeed"] = 201.
	patch, _ := objects(f.Config["patch"])
	const bpm = 128.
	var frames [][]byte
	waveSeen := false
	peaks, rests, red, green := 0, 0, 0, 0
	for i := 0; i < 360; i++ {
		now := float64(i) / frameRate
		beat := now * bpm / 60
		if i%5 == 0 {
			f.clock.update(now, now, 120, clockSample{deck: 1, sourceOrigin: "local", sourceID: "bass", playing: true, bpm: bpm, beat: math.Mod(beat, 4), position: now * 1000})
		}
		hit := math.Exp(-math.Mod(beat, 1) * 60 / bpm / .18)
		a := scoreSample(.66, .56, hit)
		a.Mid = .61
		if i >= 270 {
			a = scoreSample(.42, .12, 0)
		}
		f.lastOutputAt, f.lastOutputSignature = now-1/frameRate, patchSignature(patch)
		frame := bytes.Clone(scoreRender(f, i, a))
		if i >= 60 && i < 270 {
			frames = append(frames, frame)
			if frame[21] == 255 {
				peaks++
			}
			if frame[21] <= 32 {
				rests++
			}
			if frame[27] > 0 {
				red++
			}
			if frame[29] > 0 {
				green++
			}
			if frame[27] > 0 && frame[29] > 0 {
				t.Fatal("mixed lasers")
			}
		}
		if i >= 305 && (frame[27]|frame[28]|frame[29]|frame[30]|frame[31] != 0) {
			t.Fatal("vocal", i, frame[:33])
		}
		if i >= 305 {
			lo, hi := byte(255), byte(0)
			for j, v := range frame[4:8] {
				lo, hi = min(lo, v), max(hi, v)
				if v < 2 {
					t.Fatal("vocal LED fully off", i, j)
				}
			}
			if lo <= 5 && hi >= 220 {
				waveSeen = true
				if a, b := frame[4:8], frame[8:12]; [4]byte(a) != [4]byte(b) && [4]byte(a) != [4]byte{b[3], b[2], b[1], b[0]} {
					t.Fatal("legs match neither by colour nor by height", i, frame[4:12])
				}
			}
		}
	}
	if !waveSeen {
		t.Fatal("missing high contrast vocal wave")
	}
	yellow, cuts, bed := 0, 0, 0
	for _, frame := range frames {
		if frame[21] == 0 {
			cuts++
			if frame[23]|frame[24]|frame[25]|frame[26] != 0 {
				t.Fatal("RGBW not black")
			}
		} else if frame[21] < 50 {
			bed++
		}
		for _, v := range frame[4:12] {
			if v > 0 && v < 50 {
				t.Fatal("dim Spider pixel", v)
			}
		}
		if frame[31] == 201 {
			yellow++
		} else if frame[31] != 0 {
			t.Fatal("wrong A032 speed", frame[31])
		}
	}
	if yellow < 65 || yellow > 110 {
		t.Fatal("yellow duty", yellow)
	}
	t.Log("A032 yellow frames", yellow, "BEK cuts", cuts, "bed", bed)
	if cuts == 0 || bed == 0 {
		t.Fatal("missing BEK contrast")
	}
	lo, hi, _ := minMax(frames, 0)
	dark, bright, _ := minMax(frames, 4)
	t.Logf("Spider pan %d..%d LED %d..%d BEK peak/rest frames %d/%d laser R/G %d/%d", lo, hi, dark, bright, peaks, rests, red, green)
	if hi-lo < 125 || dark > 10 || bright < 250 || peaks < 30 || rests < 100 || red < 10 || green < 10 {
		t.Fail()
	}
}

func TestStudioResumesWideSpiderPose(t *testing.T) {
	pos := showPos{panByte: 78, tiltByte: 182}
	fr := showFrame{studio: true, style: "energetic", fresh: true, dt: 1 / frameRate, bpm: 128, trackRank: -1, cue: scoreCue{section: "drop"}}
	for i := 0; i < 10; i++ {
		fr.response.motion = i == 3
		fr.holdSpiderPose(&pos, studioAutoControls, 0)
		pos.panByte, pos.tiltByte = int(pos.pan/256), int(pos.tilt/256)
	}
	if pos.panByte <= 128 || pos.tiltByte >= 128 {
		t.Fatal("stuck after restart", pos.panByte, pos.tiltByte)
	}
}

func TestBekDirectCommand145To142(t *testing.T) {
	for _, section := range []string{"drop", "break"} {
		fr := showFrame{studio: true, fresh: true, dt: 1 / frameRate, cue: scoreCue{section: section}}
		pos := showPos{panByte: 145, tiltByte: 128, panelPanByte: 95, panelTiltByte: 95}
		st := bekHeadCommand{initialized: true, pan: 145, tilt: 128, panel: [2]int{95, 95}}
		st.live[0] = liveAxis{started: true, target: 142, left: .4, travel: .4}
		st.holdTarget(&fr, &pos, [4]manualRange{{95, 161}, {90, 166}, {59, 127}, {59, 127}}, [4]int{98, 98, 69, 69}, [4]int{158, 158, 117, 117}, 0)
		if got := motorByte(pos.pan, pos.panByte); got != 142 {
			t.Fatal(section, "expected direct 145 -> 142, got", got)
		}
	}
}

func TestBekPanIntervals(t *testing.T) {
	// Same destination and distance, different rest for each event.
	if tuning(nil).panDelay(25, 0) != 2 {
		t.Fatal("short throw floor")
	}
	var waits [2]float64
	for i, event := range []uint64{0, 0xffff000000000000} {
		var b bekRotation
		fr := showFrame{fresh: true, response: liveResponse{motion: true, event: event}}
		if b.pan(&fr, 235) != 0 {
			t.Fatal("expected full travel")
		}
		waits[i] = b.panWait
	}
	if waits != [2]float64{4, 7} {
		t.Fatal("unexpected range", waits)
	}
	for current := 0; current <= 235; current++ {
		for gap := 25; gap <= 35; gap++ {
			for event := 0; event < 236; event++ {
				target := tuning(nil).panTarget(current, uint64(event)|uint64(gap-25)<<32)
				if target < 0 || target > 235 || abs(target-current) < gap {
					t.Fatal(current, target)
				}
			}
		}
	}
	frames := renderFrameTrace(t)
	last := int(frames[0][15])
	deadline := 0.
	changes := 0
	for i, frame := range frames {
		next := int(frame[15])
		if next == last {
			continue
		}
		now := float64(i) / frameRate
		delay := tuning(nil).panDelay(next-last, 0)
		if now+1e-9 < deadline || abs(next-last) < 25 || delay < 2 || delay > 4 {
			t.Fatal(i, last, next, deadline)
		}
		deadline = now + delay
		last = next
		changes++
	}
	if changes < 7 {
		t.Fatal("pan stalled", changes)
	}
	t.Log("pan targets", changes)
}

// Keep audio fresh and the deck running throughout. A sustained pad,
// even a loud one with bass, must not cause clock-driven retargets.
func TestBekWaitsForAnActualAttack(t *testing.T) {
	f := ledPunchTraceFeature(t, true, "energetic", true)
	patch, _ := objects(f.Config["patch"])
	patch[1]["motionEnabled"] = true
	var prior []byte
	moves := [1]int{}
	for i := 0; i < 420; i++ {
		now := float64(i) / frameRate
		if i%5 == 0 {
			f.clock.update(now, now, 120, clockSample{deck: 1, sourceOrigin: "local", sourceID: "rest", playing: true, bpm: 128, beat: math.Mod(now*128/60, 4), position: now * 1000})
		}
		a := scoreSample(.63, .53, 0)
		kick := (i < 90 || i >= 330) && i%14 == 0
		if kick {
			a.Hit = 1
		}
		if i >= 90 && i < 210 {
			a = scoreSample(.19, .06, 0)
		}
		if i >= 210 && i < 330 {
			a = scoreSample(.63, .53, 0)
		}
		frame := scoreRender(f, i, a)
		for j, slot := range []int{15} {
			if prior == nil || frame[slot] == prior[slot] {
				continue
			}
			if i >= 90 && i < 210 || i >= 240 && i < 330 {
				t.Fatalf("movement without attack at frame %d A%03d", i, slot+1)
			}
			if i >= 330 {
				if !kick {
					t.Fatalf("late timer movement at %d A%03d", i, slot+1)
				}
				moves[j]++
			}
		}
		prior = bytes.Clone(frame)
	}
	for _, n := range moves {
		if n == 0 {
			t.Fatal("did not resume", moves)
		}
	}
}

func TestBekSpeedTransitionsAndBlackout(t *testing.T) {
	f := ledPunchTraceFeature(t, true, "energetic", true)
	patch, _ := objects(f.Config["patch"])
	patch[1]["motionEnabled"] = true
	patch[1]["parkPanelPan"], patch[1]["parkPanelTilt"] = 123., 121.
	var frame []byte
	var last [3]byte
	var change [3]int
	for i := 0; i < 480; i++ {
		now := float64(i) / frameRate
		if i%5 == 0 {
			f.clock.update(now, now, 120, clockSample{deck: 1, sourceOrigin: "local", sourceID: "song", playing: true, bpm: 128, beat: math.Mod(now*128/60, 4), position: now * 1000})
		}
		a := scoreSample(.66, .57, 0)
		if i%14 == 0 {
			a.Hit = 1
		}
		if i >= 240 {
			a = scoreSample(.34, .08, 0)
		}
		frame = scoreRender(f, i, a)
		for j, slot := range []int{17, 19, 20} {
			v := frame[slot]
			if i > 0 && last[j] != v {
				if i-change[j] < 30 {
					t.Fatal("speed churn", slot+1, i, change[j])
				}
				change[j] = i
			}
			last[j] = v
			speed := min(int(v), 255-int(v))
			if j != 0 {
				speed = min(int(v)-128, 255-int(v))
			}
			if i >= 135 && i < 240 && speed < 40 {
				t.Fatal("slow drop", i, slot+1, v)
			}
			if i >= 390 && speed > 30 {
				t.Fatal("fast vocal", i, slot+1, v)
			}
		}
	}
	f.lastOutputFrames = map[int][]byte{1: frame}
	f.lastOutputSignature = patchSignature(patch)
	dark := f.darkFrames()[1]
	if dark[17] != 0 || dark[19] != 123 || dark[20] != 121 || dark[15] != frame[15] || dark[16] != frame[16] {
		t.Fatal("rotation leaked through blackout", dark[15:21])
	}
	patch[1]["motionEnabled"] = false
	parked := scoreRender(f, 481, scoreSample(.72, .65, 1))
	if parked[17] != 0 || parked[19] != 123 || parked[20] != 121 {
		t.Fatal("parked fixture rotates")
	}
}
