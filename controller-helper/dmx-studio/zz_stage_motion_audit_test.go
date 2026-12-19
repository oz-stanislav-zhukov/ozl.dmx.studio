package dmxstudio

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"math"
	"testing"
	"time"
)

type stageAuditAxisPair struct {
	Changed, Diagonal, HoldFrames, MaxStep, Travel, CenterHits, HardReversals int
	PanMin, PanMax, TiltMin, TiltMax                                          int
	last, lastDelta                                                           [2]int
	lastTick                                                                  int
}

func newAuditPair(p, t byte) stageAuditAxisPair {
	return stageAuditAxisPair{HoldFrames: 300000, PanMin: int(p), PanMax: int(p), TiltMin: int(t), TiltMax: int(t), last: [2]int{int(p), int(t)}}
}
func auditAbs(x int) int {
	if x < 0 {
		return -x
	}
	return x
}
func (a *stageAuditAxisPair) sample(i int, a0, a1 byte) bool {
	to := [2]int{int(a0), int(a1)}
	if to == a.last {
		return false
	}
	dp, dt := to[0]-a.last[0], to[1]-a.last[1]
	if a.lastTick > 0 {
		a.HoldFrames = min(a.HoldFrames, i-a.lastTick)
		if i-a.lastTick < 2*90-1 {
			for n, v := range [2]int{dp, dt} {
				if v*a.lastDelta[n] < 0 && auditAbs(v) >= 6 && auditAbs(a.lastDelta[n]) >= 6 {
					a.HardReversals++
				}
			}
		}
	}
	a.Changed++
	if dp != 0 && dt != 0 {
		a.Diagonal++
	}
	if to == [2]int{128, 128} {
		a.CenterHits++
	}
	a.lastTick, a.last, a.lastDelta = i, to, [2]int{dp, dt}
	a.MaxStep = max(a.MaxStep, auditAbs(dp), auditAbs(dt))
	a.Travel += auditAbs(dp) + auditAbs(dt)
	a.PanMin, a.PanMax = min(a.PanMin, to[0]), max(a.PanMax, to[0])
	a.TiltMin, a.TiltMax = min(a.TiltMin, to[1]), max(a.TiltMax, to[1])
	return true
}

type stageAuditReport struct {
	BPM                                  int
	Mode                                 string
	Spider, Bek                          stageAuditAxisPair
	Coincident, DistinctCues, QuietTicks int
	MirroredDiagonals                    int
	NonHead, Whole, ParkedBek            string
}

func compareStageOutput(t *testing.T, bpm int, mode string) stageAuditReport {
	t.Helper()
	f, sink := positionFixture(t)
	f.Config["studioAuto"] = mode != "legacy"
	if mode == "legacy" {
		f.Config["musicMode"], f.Config["showStyle"], f.Config["showProgram"] = "hybrid", "balanced", "music"
	}
	patch, _ := objects(f.Config["patch"])
	patch[1]["motionEnabled"] = mode == "default" || mode == "legacy"
	patch[1]["parkPan"], patch[1]["parkTilt"] = 133., 135.
	f.audio.publish(scoreSample(0.45, 0.30, 0), time.Now(), f.audio.generation)
	first := bytes.Clone(sentPositionFrame(t, f, 0))
	report := stageAuditReport{BPM: bpm, Mode: mode, Spider: newAuditPair(first[0], first[1]), Bek: newAuditPair(first[15], first[16])}
	if mode == "selected" {
		for _, k := range []manualFixture{spiderManual, headManual} {
			if _, err := f.fixtureManualAction(manualRequest(f, "auto", k, "", nil), .01); err != nil {
				t.Fatal(err)
			}
		}
	}
	signature := f.lastOutputSignature
	nonHead, whole, parkedBek := sha256.New(), sha256.New(), sha256.New()
	var prev = bytes.Clone(first)
	for i := 1; i <= 180*int(frameRate); i++ {
		now := float64(i) / frameRate
		a := deviceAuditSignal(f, i, float64(bpm))
		quiet := (now >= 46 && now < 52) || (now >= 113 && now < 120)
		if quiet {
			a = audioSnapshot{}
			report.QuietTicks++
		}
		f.audio.publish(a, time.Now(), f.audio.generation)
		frame := sentPositionFrame(t, f, now)
		if f.lastOutputSignature != signature || len(frame) != 512 {
			t.Fatal("unexpected patch mutation or malformed dummy output")
		}
		if frame[15] > 235 {
			t.Fatal("head exceeded its verified hard cap")
		}
		if quiet && mode != "legacy" && (!bytes.Equal(frame[:2], prev[:2]) || !bytes.Equal(frame[15:17], prev[15:17])) {
			t.Fatalf("no-input motor drift %s at %d", mode, i)
		}
		checkStudioAutoProtected(t, frame, i)
		slotA := report.Spider.sample(i, frame[0], frame[1])
		slotB := report.Bek.sample(i, frame[15], frame[16])
		if slotA || slotB {
			report.DistinctCues++
		}
		if slotA && slotB {
			report.Coincident++
			if (int(frame[0])-int(prev[0]))*(int(frame[15])-int(prev[15])) < 0 &&
				(int(frame[1])-int(prev[1]))*(int(frame[16])-int(prev[16])) < 0 {
				report.MirroredDiagonals++
			}
		}
		if mode == "parked" {
			parkedBek.Write(frame[15:17])
			if frame[15] != 133 || frame[16] != 135 {
				t.Fatal("unselected parked head moved")
			}
		}
		whole.Write(frame)
		nonHead.Write(frame[2:15])
		nonHead.Write(frame[17:])
		copy(prev, frame)
	}
	// Explicit fixture control retains fixed poses.
	if mode != "legacy" && (report.Bek.MaxStep > 2*bekPoseReach || report.Spider.MaxStep > 2*spiderDropReach) {
		t.Fatal("bound not respected")
	}
	// Interpolated frames are not new destinations. TestBekGlideHoldAndSpeed
	// measures the rest between moves. Check actual transmitted steps here.
	if mode == "default" && (report.Bek.MaxStep > 2 || report.Spider.MaxStep > 2) {
		t.Fatal("coarse frame step exceeded")
	}
	if mode == "selected" && report.Bek.HoldFrames < 90 {
		t.Fatal("explicit mechanical hold got shorter")
	}
	before := bytes.Clone(f.lastOutputFrames[1])
	f.Blackout()
	if f.Running || len(f.Routes) != 0 || len(f.manual.autoHeads) != 0 {
		t.Fatal("dummy blackout did not exit active motion")
	}
	for _, frame := range sink.frames[len(sink.frames)-3:] {
		checkStudioAutoProtected(t, frame, -1)
		if !bytes.Equal(frame[:2], before[:2]) || !bytes.Equal(frame[15:17], before[15:17]) {
			t.Fatal("blackout moved an axis")
		}
	}
	report.NonHead = fmt.Sprintf("%x", nonHead.Sum(nil))
	report.Whole = fmt.Sprintf("%x", whole.Sum(nil))
	if mode == "parked" {
		report.ParkedBek = fmt.Sprintf("%x", parkedBek.Sum(nil))
	}
	return report
}

func TestAuditStageRhythmComparisons(t *testing.T) {
	for _, bpm := range []int{85, 128, 174} {
		for _, mode := range []string{"selected", "default", "parked", "legacy"} {
			report := compareStageOutput(t, bpm, mode)
			data, err := json.Marshal(report)
			if err != nil {
				t.Fatal(err)
			}
			fmt.Printf("STAGE_AUDIT %s\n", data)
		}
	}
}

func TestAuditStageMotionNeverFollowsClockAlone(t *testing.T) {
	f, _ := positionFixture(t)
	f.Config["studioAuto"] = true
	patch, _ := objects(f.Config["patch"])
	patch[1]["motionEnabled"] = false
	f.audio.publish(scoreSample(.51, .39, 0), time.Now(), f.audio.generation)
	first := bytes.Clone(sentPositionFrame(t, f, 0))
	for _, k := range []manualFixture{spiderManual, headManual} {
		if _, err := f.fixtureManualAction(manualRequest(f, "auto", k, "", nil), .01); err != nil {
			t.Fatal(err)
		}
	}
	for i := 1; i <= 600; i++ {
		now := float64(i) / frameRate
		f.clock.update(now, now, 144, clockSample{deck: 1, sourceOrigin: "local", sourceID: "flat-test", playing: true, bpm: 144, beat: math.Mod(now*144/60, 4), position: now * 1000})
		f.audio.publish(scoreSample(.51, .39, 0), time.Now(), f.audio.generation)
		got := sentPositionFrame(t, f, now)
		if !bytes.Equal(got[:2], first[:2]) || !bytes.Equal(got[15:17], first[15:17]) {
			t.Fatal("metronome created a mechanical command")
		}
	}
}
