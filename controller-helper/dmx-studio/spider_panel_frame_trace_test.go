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
func TestSpiderFixedPosesAndBekPanelPositionFinalFrame(t *testing.T) {
	frames := renderFrameTrace(t)
	first := -1
	lastP, lastT, lastChange := int(frames[0][0]), int(frames[0][1]), 0
	for i, fr := range frames {
		sec := float64(i+1) / frameRate
		p, q := int(fr[0]), int(fr[1])
		// 2026-12-19: soft parts sway smoothly (at most a byte or two per
		// frame); only pose jumps are held to the beat cadence.
		smooth := abs(p-lastP) <= 2 && abs(q-lastT) <= 2
		if smooth && (p != lastP || q != lastT) {
			if sec >= staleFrom && sec < staleTo {
				t.Fatalf("Spider moved on stale audio at %.2fs", sec)
			}
			if first < 0 {
				first = i
			}
			lastP, lastT = p, q
		}
		if !smooth {
			if sec >= staleFrom && sec < staleTo+.3 { // fast poses may answer the first fresh beat
				t.Fatalf("Spider moved on stale audio at %.2fs", sec)
			}
			// Shortest musical hold: one beat (drop/build), floor spiderHoldFloor.
			if first >= 0 && float64(i-lastChange)/frameRate < math.Max(spiderDropFloor, .9*60/traceBPM)-1e-9 {
				t.Fatalf("Spider pose held only %.2fs at %.2fs", float64(i-lastChange)/frameRate, sec)
			}
			if first >= 0 && p != lastP && q != lastT && p == q {
				t.Fatalf("both legs moved the same way in one cue at %.2fs", sec)
			}
			if first < 0 {
				first = i
			}
			lastP, lastT, lastChange = p, q, i
		}
		for _, slot := range []int{19, 20} { // A020, A021
			if fr[slot] > 127 {
				t.Fatalf("A%03d=%d entered rotation branch at %.2fs", slot+1, fr[slot], sec)
			}
		}
		checkStudioAutoProtected(t, fr, i)
	}
	if first < 0 {
		t.Fatal("Spider never received a command")
	}
	for _, slot := range []int{0, 1} {
		_, _, seen := minMax(frames[first:], slot)
		if !seen[98] || !seen[158] {
			t.Fatalf("A%03d did not reach both fixed poses: %v", slot+1, seen)
		}
	}
	lo, hi, _ := minMax(frames, 19)
	t.Logf("Spider poses {98,158}; A020 range %d..%d", lo, hi)
	checkBekFixedPoses(t, frames)
}

// BEKBOES under Studio Auto: A016/A017 fixed 98/158 poses, A020/A021 fixed
// 69/117 poses (never >127). Exactly one of the four channels changes per
// accepted cue, at least bekHeadHoldSeconds apart; nothing on stale audio.
func checkBekFixedPoses(t *testing.T, frames [][]byte) {
	t.Helper()
	slots := [...]int{15, 16, 19, 20}
	poses := map[int][2]byte{15: {98, 158}, 16: {98, 158}, 19: {69, 117}, 20: {69, 117}}
	moved := map[int]bool{}
	last, lastChange := frames[0], -1
	for i, fr := range frames {
		sec := float64(i+1) / frameRate
		n := 0
		for _, s := range slots {
			if fr[s] != last[s] {
				n++
				moved[s] = true
			}
			if fr[s] > 127 && (s == 19 || s == 20) {
				t.Fatalf("A%03d=%d in rotation branch at %.2fs", s+1, fr[s], sec)
			}
			if p := poses[s]; moved[s] && fr[s] != p[0] && fr[s] != p[1] {
				t.Fatalf("intermediate A%03d=%d at %.2fs", s+1, fr[s], sec)
			}
		}
		if n > 1 {
			t.Fatalf("%d BEKBOES channels changed in one frame at %.2fs", n, sec)
		}
		if n == 1 {
			if sec >= staleFrom && sec < staleTo+.3 { // fast poses may answer the first fresh beat
				t.Fatalf("BEKBOES moved on stale audio at %.2fs", sec)
			}
			if lastChange >= 0 && float64(i-lastChange)/frameRate < math.Max(bekHeadHoldSeconds, bekHeadHoldBeats*60/traceBPM)-1e-9 {
				t.Fatalf("BEKBOES command held only %.2fs", float64(i-lastChange)/frameRate)
			}
			lastChange = i
		}
		last = fr
	}
	for _, s := range slots {
		_, _, seen := minMax(frames[len(frames)/2:], s)
		if p := poses[s]; !moved[s] || !seen[int(p[0])] && !seen[int(p[1])] {
			t.Fatalf("A%03d never reached a fixed pose: %v", s+1, seen)
		}
	}
	for _, s := range []int{15, 16} {
		_, _, seen := minMax(frames, s)
		if !seen[98] || !seen[158] {
			t.Fatalf("A%03d did not use both body poses: %v", s+1, seen)
		}
	}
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
