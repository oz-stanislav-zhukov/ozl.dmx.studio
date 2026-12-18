package dmxstudio

import "testing"

func testStageWindow(reach int) stageWindow {
	return stageWindow{
		center: stagePoint{128, 128}, reach: stagePoint{reach, reach},
		rails: [2]manualRange{{Min: 91, Max: 165}, {Min: 91, Max: 165}},
	}
}

func onStagePath(path stagePath, w stageWindow, p stagePoint, sign int) bool {
	for _, line := range [][]stagePoint{path.edge, path.farther, path.near} {
		for _, offset := range line {
			if w.position(offset, path.unit, sign) == p {
				return true
			}
		}
	}
	return false
}

func TestStageHeadMovesOnlyBetweenAuthoredPositions(t *testing.T) {
	cases := []struct {
		name  string
		path  stagePath
		reach int
	}{
		{"studio spider", smallSpiderStage, 8},
		{"direct spider", wideSpiderStage, 30},
		{"bek main head", roundedHeadStage, 16},
		{"bek main head at fast tempo", compactHeadStage, 11},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			w := testStageWindow(tc.reach)
			l, r := stageHeadWalk{}, stageHeadWalk{}
			left, right := w.center, w.center
			lo, hi := w.center, w.center
			diagonals := 0
			for i := 0; i < 80; i++ {
				a := l.target(tc.path, w, left, 1, 8)
				b := r.target(tc.path, w, right, -1, 8)
				if a == left {
					if b != right {
						t.Fatal("opposite fixture moved when its matching cue was held")
					}
					continue
				}
				if a[0]+b[0] != 256 || a[1]+b[1] != 256 {
					t.Fatal("opposite fixture choreography lost its mirror")
				}
				if !onStagePath(tc.path, w, a, 1) || !onStagePath(tc.path, w, b, -1) ||
					!w.contains(a) || !w.contains(b) || !stageNear(left, a, 8) || !stageNear(right, b, 8) {
					t.Fatalf("not a reachable authored position: %v -> %v, %v -> %v", left, a, right, b)
				}
				if a == w.center || b == w.center {
					t.Fatal("fixture was repeatedly dragged through center")
				}
				if a[0] != left[0] && a[1] != left[1] {
					diagonals++
				}
				for j, value := range a {
					lo[j], hi[j] = min(lo[j], value), max(hi[j], value)
				}
				left, right = a, b
			}
			if lo != (stagePoint{128 - tc.reach, 128 - tc.reach}) ||
				hi != (stagePoint{128 + tc.reach, 128 + tc.reach}) || diagonals < 12 {
				t.Fatalf("didn't traverse the held diagonal look: range %v–%v, %d diagonals", lo, hi, diagonals)
			}
		})
	}
}

func TestStageNoSyntheticApproachOrImmediateHardReverse(t *testing.T) {
	w := testStageWindow(16)
	from := stagePoint{166, 163}
	w.rails = [2]manualRange{{91, 172}, {91, 172}}
	var spin stageHeadWalk
	for i := 0; i < 30; i++ {
		if p := spin.target(roundedHeadStage, w, from, 1, 8); p != from {
			t.Fatalf("invented a catch-up command for a distant incoming pose %v -> %v", from, p)
		}
	}
	known := stagePoint{133, 135}
	if p := spin.target(roundedHeadStage, w, known, -1, 8); p == known {
		t.Fatal("could not enter the authored path at the known park")
	}
	from = w.position(roundedHeadStage.edge[1], roundedHeadStage.unit, 1)
	spin = stageHeadWalk{pathID: roundedHeadPath, entered: true, index: 1, last: stagePoint{-8, 0}}
	if p := spin.target(roundedHeadStage, w, from, 1, 8); p != from {
		t.Fatalf("immediate sizable command reversal: %v -> %v", from, p)
	}
	if p := spin.target(roundedHeadStage, w, from, 1, 8); p != w.position(roundedHeadStage.edge[2], roundedHeadStage.unit, 1) {
		t.Fatalf("held reversal did not continue on the following eligible cue: %v", p)
	}
}

func TestStageCueReactsToMusicAndSeparateBanks(t *testing.T) {
	var lead, answer, offGrid stageHeadCue
	f := showFrame{hit: .9}
	f.cue.studioDownbeat = true
	if lead.accepts(&f, true, false) {
		t.Fatal("beat grid alone launched motion")
	}
	f.cue.studioOnset = true
	if lead.accepts(&f, false, false) || answer.accepts(&f, false, true) {
		t.Fatal("actual onset cut the mechanical hold short")
	}
	if !lead.accepts(&f, true, false) || answer.accepts(&f, true, true) {
		t.Fatal("lead and answer did not separate on the first real drum cue")
	}
	if !answer.accepts(&f, true, true) {
		t.Fatal("confirmed following attack did not let answer enter")
	}
	f.hit, f.cue.studioDownbeat = .37, false
	if offGrid.accepts(&f, true, false) || !offGrid.accepts(&f, true, false) {
		t.Fatal("clean off-grid attacks failed their two-confirmation path")
	}
}
