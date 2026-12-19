package dmxstudio

import "testing"

// A track with a quiet intro, a loud passage and a quiet break: ranks follow
// the loudness, and driveSection turns it into soft / drop.
func TestOverviewRanksAndDriveSection(t *testing.T) {
	const rate = 4.0
	var bands []byte
	for i := 0; i < 240; i++ { // 60 s
		v := byte(40)
		if i >= 80 && i < 160 {
			v = 220
		}
		bands = append(bands, v, v, v)
	}
	rank := overviewRanks(bands, rate)
	if rank == nil || rank[20] > .4 || rank[120] < .7 || rank[220] > .4 {
		t.Fatalf("ranks: intro %v drop %v break %v", rank[20], rank[120], rank[220])
	}
	var h overviewHints
	h.tracks = map[int]overviewTrack{1: {"g", rate, rank}}
	fr := showFrame{}
	for _, c := range []struct {
		at      float64
		section string
		want    string
	}{{5000, "groove", "soft"}, {30000, "groove", "soft"}, {30000, "build", "build"}, {55000, "drop", "soft"}} {
		fr.trackRank, fr.cue.section = h.rankAt(1, c.at), c.section
		if got := fr.driveSection(); got != c.want {
			t.Fatalf("at %.0f ms %s: %s, want %s", c.at, c.section, got, c.want)
		}
	}
	fr.trackRank, fr.cue.section = -1, "groove" // no analysis: live audio only
	if fr.driveSection() != "soft" {
		t.Fatal("unknown track must not strobe a groove")
	}
	if h.rankAt(1, 61000) != -1 || h.rankAt(2, 1000) != -1 {
		t.Fatal("rank outside the analysed track")
	}
}
