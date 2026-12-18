package dmxstudio

import (
	"bytes"
	"strings"
	"testing"
)

func positionFixture(t *testing.T) (*Feature, *capturedOutput) {
	t.Helper()
	f := showFeature(t)
	f.Config["musicMode"], f.Config["showStyle"] = "off", "manual"
	f.Config["effect"] = "Static"
	f.Config["pan"], f.Config["tilt"] = 32768.0, 32768.0
	f.Config["width"], f.Config["height"] = 10000.0, 10000.0
	patch, _ := objects(f.Config["patch"])
	patch[0]["motionEnabled"] = true
	fake := &capturedOutput{}
	f.Routes = []route{{output: map[string]any{"universe": 1.0, "protocol": "ftdi"}, adapter: fake}}
	f.Running = true // No real Start or hardware adapter: only an in-memory capture.
	return f, fake
}

func sentPositionFrame(t *testing.T, f *Feature, now float64) []byte {
	t.Helper()
	f.frames = f.Render(now)
	if err := f.sendAll(f.frames, false); err != nil {
		t.Fatal(err)
	}
	patch, _ := objects(f.Config["patch"])
	f.lastOutputFrames, f.lastOutputAt, f.lastOutputSignature = f.frames, now, patchSignature(patch)
	return f.frames[1]
}

func claimPositionRequest(f *Feature, key manualFixture) map[string]any {
	req := manualRequest(f, "takeover", key, "", nil)
	req["axisDrive"] = "fixture"
	return req
}

func takePosition(t *testing.T, f *Feature, key manualFixture, now float64) string {
	t.Helper()
	ack, err := f.fixtureManualAction(claimPositionRequest(f, key), now)
	if err != nil {
		t.Fatal(err)
	}
	return ack.(map[string]any)["leaseToken"].(string)
}

func positionRequest(f *Feature, key manualFixture, token string, from int, values map[string]any) map[string]any {
	req := manualRequest(f, "update", key, token, values)
	req["deviceTarget"] = map[string]any{"from": from}
	return req
}

func TestDevicePositionVerifiedNamedAxesChangeOneByteAndHold(t *testing.T) {
	for _, candidate := range []struct {
		key          manualFixture
		axis         string
		index, delta int
	}{
		{headManual, "pan", 15, 18},
		{headManual, "tilt", 16, -15},
		{spiderManual, "pan", 0, 20},
		{spiderManual, "tilt", 1, -17},
	} {
		t.Run(candidate.key.Profile+"/"+candidate.axis, func(t *testing.T) {
			f, fake := positionFixture(t)
			start := append([]byte(nil), sentPositionFrame(t, f, 1)...)
			token := takePosition(t, f, candidate.key, 1.01)
			prev := int(start[candidate.index])
			want := prev + candidate.delta
			command := positionRequest(f, candidate.key, token, prev, map[string]any{candidate.axis: want})
			if _, err := f.fixtureManualAction(command, 1.02); err == nil {
				t.Fatal("takeover sent a target before its hold interval")
			}
			for _, at := range []float64{1.1, 1.35, 1.65} {
				if got := sentPositionFrame(t, f, at); !bytes.Equal(got, start) {
					t.Fatal("capture/readback generated movement")
				}
			}
			count := len(fake.frames)
			if _, err := f.fixtureManualAction(command, 1.66); err != nil {
				t.Fatal(err)
			}
			if len(fake.frames) != count || !bytes.Equal(f.frames[1], start) {
				t.Fatal("acknowledgement sent or mutated an output frame")
			}
			if _, err := f.fixtureManualAction(command, 1.67); err == nil {
				t.Fatal("a second command stacked ahead of the first frame")
			}
			expected := append([]byte(nil), start...)
			expected[candidate.index] = byte(want)
			for i := 0; i < 12; i++ {
				got := sentPositionFrame(t, f, 1.68+float64(i)/frameRate)
				if !bytes.Equal(got, expected) {
					t.Fatal("intermediate byte, neighboring channel, panel, or other fixture changed", candidate.index, got[:33])
				}
			}
			another := positionRequest(f, candidate.key, token, want, map[string]any{candidate.axis: want - 1})
			if _, err := f.fixtureManualAction(another, 2.07); err == nil {
				t.Fatal("accepted command during the per-fixture settle interval")
			}
			peer := spiderManual
			at := 2.08
			if candidate.key == spiderManual {
				peer = headManual
			}
			sentPositionFrame(t, f, at)
			peerToken := takePosition(t, f, peer, at+.01)
			sentPositionFrame(t, f, at+.65)
			// The peer's old hold is still independent of the other fixture's scope.
			peerFrom := int(f.frames[1][peer.Address-1])
			peerCommand := positionRequest(f, peer, peerToken, peerFrom, map[string]any{"pan": peerFrom + 4})
			if _, err := f.fixtureManualAction(peerCommand, at+.66); err != nil {
				t.Fatal("another fixture shared the wrong lease/settling window", err)
			}
		})
	}
}

func TestDevicePositionGuardsStaleAtomicParkedAndLegacy(t *testing.T) {
	f, fake := positionFixture(t)
	old := append([]byte(nil), sentPositionFrame(t, f, 1)...)
	ph, _ := objects(f.Config["patch"])
	ph[0]["motionEnabled"] = false
	if _, err := f.fixtureManualAction(claimPositionRequest(f, spiderManual), 1.3); err == nil {
		t.Fatal("a stale successful frame was used to capture Spider")
	}
	ph[0]["motionEnabled"] = true
	if _, err := f.fixtureManualAction(claimPositionRequest(f, manualFixture{1, 17, headManual.Profile}), 1.01); err == nil {
		t.Fatal("similarly named unpatched fixture claimed")
	}
	if _, err := f.fixtureManualAction(positionRequest(f, headManual, "", int(old[15]), map[string]any{"pan": 140}), 1.01); err == nil {
		t.Fatal("Auto permitted position update")
	}
	token := takePosition(t, f, headManual, 1.01)
	sentPositionFrame(t, f, 1.65)
	prev := int(f.frames[1][15])
	allowed := positionRequest(f, headManual, token, prev, map[string]any{"pan": prev + 11})
	staleRevision := positionRequest(f, headManual, token, prev, map[string]any{"pan": prev + 11})
	staleRevision["patchRevision"] = "old"
	for _, invalid := range []map[string]any{
		staleRevision,
		positionRequest(f, headManual, strings.Repeat("f", 32), prev, map[string]any{"pan": prev + 11}),
		positionRequest(f, headManual, token, prev+1, map[string]any{"pan": prev + 11}),
		positionRequest(f, headManual, token, prev, map[string]any{"pan": 250}),
		positionRequest(f, headManual, token, prev, map[string]any{"pan": prev + 11, "tilt": 122}),
		positionRequest(f, headManual, token, prev, map[string]any{"panelPan": 141}),
		positionRequest(f, headManual, token, prev, map[string]any{"laserRed1": 130}),
		manualRequest(f, "update", headManual, token, map[string]any{"pan": prev + 11}),
	} {
		if _, err := f.fixtureManualAction(invalid, 1.66); err == nil {
			t.Fatal("invalid axis intent accepted")
		}
		if f.manual.leases[headManual].positionTarget != nil {
			t.Fatal("invalid update left a deferred target")
		}
	}
	if _, err := f.fixtureManualAction(allowed, 2.01); err == nil {
		t.Fatal("stale previous output accepted")
	}
	sentPositionFrame(t, f, 2.02)
	if _, err := f.fixtureManualAction(allowed, 2.03); err != nil {
		t.Fatal(err)
	}
	if got := sentPositionFrame(t, f, 2.30); got[15] != byte(prev) {
		t.Fatal("pending intent replayed into stale frame")
	}
	if _, err := f.fixtureManualAction(allowed, 2.31); err != nil {
		t.Fatal("fresh new deliberate gesture after stale drop blocked", err)
	}
	if _, err := f.Action(map[string]any{"action": "stop"}); err != nil {
		t.Fatal(err)
	}
	for _, frame := range fake.frames[len(fake.frames)-3:] {
		if frame[15] != byte(prev) || frame[19] != old[19] || frame[20] != old[20] {
			t.Fatal("Blackout leaked a pending head or unrelated panel position")
		}
		for _, off := range append(append([]int{}, spiProtected...), 17, 18, 22, 27, 28, 29, 30, 31, 32) {
			if frame[off] != 0 {
				t.Fatal("protected output is nonzero", off)
			}
		}
	}
	if _, err := f.fixtureManualAction(allowed, 2.34); err == nil {
		t.Fatal("Blackout kept old lease")
	}

	legacy, _ := positionFixture(t)
	sentPositionFrame(t, legacy, 1)
	out, err := legacy.fixtureManualAction(manualRequest(legacy, "takeover", headManual, "", nil), 1.01)
	if err != nil {
		t.Fatal(err)
	}
	oldToken := out.(map[string]any)["leaseToken"].(string)
	if _, err = legacy.fixtureManualAction(manualRequest(legacy, "update", headManual, oldToken, map[string]any{"pan": 145}), 1.02); err == nil {
		t.Fatal("old client fell back to a motor ramp without confirming the prior byte")
	}
	if _, err = legacy.fixtureManualAction(manualRequest(legacy, "update", headManual, oldToken, map[string]any{"red": 10}), 1.03); err != nil {
		t.Fatal("old client's verified dimmer/color write was lost", err)
	}
	if got := sentPositionFrame(t, legacy, 1.04)[15]; got != 128 {
		t.Fatal("old client unexpectedly issued motion")
	}
}

func TestDevicePositionsSeparateFixturesAndHoldThroughRelease(t *testing.T) {
	f, _ := positionFixture(t)
	original := append([]byte(nil), sentPositionFrame(t, f, 1)...)
	head := takePosition(t, f, headManual, 1.01)
	spider := takePosition(t, f, spiderManual, 1.02)
	sentPositionFrame(t, f, 1.65)
	one := int(original[15]) + 24
	two := int(original[1]) - 15
	if _, e := f.fixtureManualAction(positionRequest(f, headManual, head, int(original[15]), map[string]any{"pan": one}), 1.66); e != nil {
		t.Fatal(e)
	}
	if _, e := f.fixtureManualAction(positionRequest(f, spiderManual, spider, int(original[1]), map[string]any{"tilt": two}), 1.67); e != nil {
		t.Fatal("another fixture cannot be blocked by pending direct head", e)
	}
	next := sentPositionFrame(t, f, 1.68)
	if next[15] != byte(one) || next[1] != byte(two) {
		t.Fatal("independent explicit targets were not applied to both fixtures", next[15], next[1])
	}
	if _, e := f.fixtureManualAction(manualRequest(f, "release", headManual, head, nil), 1.7); e != nil {
		t.Fatal(e)
	}
	for i := 1; i <= 30; i++ {
		got := sentPositionFrame(t, f, 1.7+float64(i)/frameRate)
		if got[15] != byte(one) || got[1] != byte(two) {
			t.Fatal("return switched an axis away from its held target before the settle interval")
		}
	}
	if f.manual.leases[headManual] == nil || !f.manual.leases[headManual].releasing {
		t.Fatal("return gave up the fixture while its target was still settling")
	}
	for i := 1; i <= 80; i++ {
		sentPositionFrame(t, f, 2.7+float64(i)/frameRate)
	}
	if f.manual.leases[headManual] != nil || f.manual.leases[spiderManual] == nil {
		t.Fatal("releasing one fixture did not return independently")
	}
}
