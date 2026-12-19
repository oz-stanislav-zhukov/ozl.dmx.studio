package dmxstudio

import (
	"math"
	"testing"
)

// feed plays four-on-the-floor at 120 BPM; ring is the bass left between hits.
func feedKicks(k *bekKick, fr *showFrame, hits int, ring float64) {
	fr.dt, fr.bpm, fr.fresh = .025, 120, true
	for i := 0; i < hits*20; i++ {
		at := i % 20
		fr.director.Kick = at == 0
		fr.bass = math.Max(ring, .8*math.Exp(-float64(at)/5))
		k.tick(fr)
	}
	fr.kick = *k
}

func dropFrame(t tuning) *showFrame {
	fr := &showFrame{tune: t, trackRank: -1}
	fr.cue.section = "drop"
	return fr
}

func TestBekKickSeparatesDrumFromLongBass(t *testing.T) {
	set := tuning{"bek.kick.hits": 4., "bek.kick.tail": 30.}
	for _, c := range []struct {
		hits int
		ring float64
		want string
	}{{3, .1, "build"}, {5, .1, "drop"}, {12, .7, "build"}} {
		var k bekKick
		fr := dropFrame(set)
		feedKicks(&k, fr, c.hits, c.ring)
		if got := fr.spinSection(); got != c.want {
			t.Error(c, got, k)
		}
		fr.section = "drop"
		if fr.spinSection() != "drop" {
			t.Error("a held look must win")
		}
	}
	var k bekKick
	fr := dropFrame(tuning{"bek.kick.miss": 1.5})
	feedKicks(&k, fr, 4, .1)
	if fr.spinSection() != "drop" {
		t.Fatal("kicks are there")
	}
	fr.director.Kick = false
	for i := 0; i < 40; i++ {
		k.tick(fr)
	}
	if fr.kick = k; fr.spinSection() != "build" {
		t.Fatal("no kick for two beats")
	}
}

func TestBekSpinDefaultsAskForNothing(t *testing.T) {
	if fr := dropFrame(nil); fr.spinSection() != "drop" {
		t.Fatal("defaults must keep the drop")
	}
}

func TestBekSpinReachesFullSpeedAtOnce(t *testing.T) {
	set := tuning{"bek.head.drop": 100., "bek.panel.drop": 100., "bek.spin.vary": 0., "bek.spin.lag": 0., "bek.spin.dropReverse": 0., "bek.spin.holdMin": 30., "bek.spin.holdMax": 30.}
	for i, full := range [3][2]int{{126, 129}, {190, 192}, {190, 192}} {
		fr := dropFrame(set)
		fr.dt, fr.fresh, fr.cue.section = .025, true, "build"
		var s bekSpeed
		slow := s.tick(fr, i)
		fr.cue.section = "drop"
		if fast := s.tick(fr, i); fast == slow || fast != full[0] && fast != full[1] {
			t.Error(i, slow, fast)
		}
	}
}
