package dmxstudio

import (
	"bytes"
	"testing"
	"time"
)

func TestDeviceMergeManualLeaseLeavesPeerAutoAndSeedsHeadReturn(t *testing.T) {
	f, baseline := deviceAuditAuto(t, true), deviceAuditAuto(t, true)
	f.Running, baseline.Running = true, true
	f.Routes = []route{{output: map[string]any{"universe": 1.0, "protocol": "ftdi"}, adapter: &capturedOutput{}}}
	var token string
	target := -1
	returnTick := -1
	for i := 0; i < 450; i++ {
		now := float64(i) / frameRate
		base := scoreRender(baseline, i, deviceAuditSignal(baseline, i, 128))
		input := deviceAuditSignal(f, i, 128)
		f.audio.publish(input, time.Now(), f.audio.generation)
		out := sentPositionFrame(t, f, now)
		checkStudioAutoProtected(t, out, i)
		if !bytes.Equal(out[:15], base[:15]) {
			t.Fatalf("Spider Auto changed while BEK was manually leased at tick %d", i)
		}
		switch i {
		case 60:
			token = takePosition(t, f, headManual, now+.001)
		case 84:
			prior := int(out[15])
			// Live Auto may be at either edge at takeover. Move toward center.
			target = prior + 16
			if prior > 128 {
				target = prior - 16
			}
			if _, e := f.fixtureManualAction(positionRequest(f, headManual, token, prior, map[string]any{"pan": target}), now+.001); e != nil {
				t.Fatal(e)
			}
		case 93:
			if _, e := f.fixtureManualAction(manualRequest(f, "release", headManual, token, nil), now+.001); e != nil {
				t.Fatal(e)
			}
		}
		if i >= 85 && returnTick == -1 {
			if out[15] != byte(target) {
				t.Fatal("manual or staged release sent an intermediate head byte", i, out[15], target)
			}
			if _, held := f.manual.leases[headManual]; !held {
				returnTick = i
			}
		}
		if returnTick >= 0 && i > returnTick && i <= returnTick+20 && out[15] != byte(target) {
			t.Fatal("Auto resumed from a stale hidden target instead of the held head", i, out[15], target)
		}
	}
	if returnTick < 0 {
		t.Fatal("manually captured fixture never returned to Auto")
	}
}
