package dmxstudio

import (
	"bytes"
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"
)

func sourceBody(f *Feature, fixture manualFixture, token, field, before, source string) map[string]any {
	return map[string]any{"action": "fixture-manual-source", "patchRevision": f.manual.revision,
		"fixture":    map[string]any{"universe": fixture.Universe, "address": fixture.Address, "profile": fixture.Profile},
		"leaseToken": token, "field": field, "before": before, "source": source}
}
func sourceFeature(t *testing.T) (*Feature, string, string) {
	t.Helper()
	f := showFeature(t)
	f.Config["musicMode"], f.Config["effect"], f.Config["showStyle"] = "off", "Static", "manual"
	for _, c := range []string{"intensity", "red", "green", "blue", "white"} {
		f.Config[c] = 255.
	}
	f.frames = f.Render(0)
	f.Running = true // synthetic frames only; no output loop, API listener or device
	return f, manualCapture(t, f, headManual)["leaseToken"].(string),
		manualCapture(t, f, spiderManual)["leaseToken"].(string)
}
func TestScopedSourceAtomicOwnerPersistenceAndConflicts(t *testing.T) {
	f, token, other := sourceFeature(t)
	lease := f.manual.leases[headManual]
	oldTarget := lease.target["red"]
	configBefore, _ := json.Marshal(f.Config)
	commit := func(q map[string]any, success bool) {
		t.Helper()
		res, err := f.Action(q)
		if (err == nil) != success {
			t.Fatalf("%s from %s to %s: %v", q["field"], q["before"], q["source"], err)
		}
		if success {
			a := res.(map[string]any)
			if a["applied"] != true || a["field"] != q["field"] || a["source"] != q["source"] || a["leaseOwnerId"] != lease.owner ||
				a["leaseToken"] != nil {
				t.Fatal("incomplete/unsafe scoped acknowledgment")
			}
		}
	}
	for _, field := range []string{"pan", "panelPan", "zero", "laserRed1", "yellowStrobe", "led1", "reset"} {
		commit(sourceBody(f, headManual, token, field, "manual", "hit"), false)
	}
	commit(sourceBody(f, headManual, other, "red", "manual", "hit"), false)
	repatched := sourceBody(f, headManual, token, "red", "manual", "hit")
	repatched["patchRevision"] = "old"
	commit(repatched, false)
	extra := sourceBody(f, headManual, token, "red", "manual", "hit")
	extra["config"] = map[string]any{"bpm": 166}
	commit(extra, false)
	commit(sourceBody(f, headManual, token, "red", "manual", "hit"), true)
	commit(sourceBody(f, headManual, token, "red", "manual", "mid"), false)
	var wg sync.WaitGroup
	errs := make(chan error, 2)
	for _, field := range []string{"green", "blue"} {
		wg.Add(1)
		go func(field string) {
			defer wg.Done()
			_, err := f.Action(sourceBody(f, headManual, token, field, "manual", "mid"))
			errs <- err
		}(field)
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		if err != nil {
			t.Fatal(err)
		}
	}
	if lease != f.manual.leases[headManual] || f.manual.leases[spiderManual].token != other || !f.Running || oldTarget != lease.target["red"] {
		t.Fatal("commit replaced a lease, edited a manual byte or changed output mode")
	}
	copyConfig := map[string]any{}
	for k, v := range f.Config {
		if k != manualChannelAudioKey {
			copyConfig[k] = v
		}
	}
	var before map[string]any
	_ = json.Unmarshal(configBefore, &before)
	delete(before, manualChannelAudioKey)
	want, _ := json.Marshal(before)
	got, _ := json.Marshal(copyConfig)
	if !bytes.Equal(want, got) {
		t.Fatal("unrelated configuration changed")
	}
	persisted, err := os.ReadFile(filepath.Join(f.state, "show.json"))
	if err != nil || bytes.Contains(persisted, []byte(token)) {
		t.Fatal("unexpected persistence")
	}
	opened, err := NewFeature(f.state)
	if err != nil || opened.manualAudioSources(headManual)["green"] != "mid" || opened.manualAudioSources(headManual)["red"] != "hit" || opened.Running {
		t.Fatal("source didn't survive reopening without lease")
	}
	f.frames[1][23] = 98
	commit(sourceBody(f, headManual, token, "red", "hit", "manual"), true)
	if lease.target["red"] != 98 || f.manualAudioSources(headManual)["blue"] != "mid" {
		t.Fatal("did not pick up actual hand value or changed adjacent field")
	}
	f.state = filepath.Join(f.state, "not-directory")
	if err := os.WriteFile(f.state, []byte("fixture"), 0600); err != nil {
		t.Fatal(err)
	}
	commit(sourceBody(f, headManual, token, "red", "manual", "bass"), false)
	if f.manualAudioSources(headManual)["red"] != "" {
		t.Fatal("failed save changed live source")
	}
	lease.until = 0
	commit(sourceBody(f, headManual, token, "red", "manual", "bass"), false)
	f.Running = false
	commit(sourceBody(f, spiderManual, other, "led1", "manual", "bass"), false)
}
func TestScopedSourceRealRendererTracksEachIndependentBinding(t *testing.T) {
	f, t1, t2 := sourceFeature(t)
	for _, b := range []struct {
		k                    manualFixture
		token, field, source string
	}{
		{headManual, t1, "red", "bass"}, {headManual, t1, "green", "mid"}, {headManual, t1, "blue", "high"},
		{headManual, t1, "white", "hit"}, {headManual, t1, "intensity", "level"},
		{spiderManual, t2, "intensity", "level"}, {spiderManual, t2, "led1", "bass"}, {spiderManual, t2, "led2", "mid"},
		{spiderManual, t2, "led3", "high"}, {spiderManual, t2, "led4", "hit"},
		{spiderManual, t2, "led5", "mid"}, {spiderManual, t2, "led6", "high"},
		{spiderManual, t2, "led7", "level"}, {spiderManual, t2, "led8", "bass"},
	} {
		if _, err := f.Action(sourceBody(f, b.k, b.token, b.field, "manual", b.source)); err != nil {
			t.Fatal(err)
		}
	}
	lo, hi := map[int]int{}, map[int]int{}
	slots := []int{3, 5, 6, 7, 8, 9, 10, 11, 12, 22, 24, 25, 26, 27}
	for _, n := range slots {
		lo[n] = 256
	}
	start := f.start
	independent := false
	for i := 1; i <= 330; i++ {
		w := func(phase int) float64 {
			if (i+phase)%30 < 15 {
				return .46 // only 23 raw DMX counts of swing
			}
			return .55
		}
		hit := 0.
		if i%30 == 0 {
			hit = 1
		}
		a := audioSnapshot{Enabled: true, Available: true, State: "listening", Level: w(0), Bass: w(8), Mid: w(16), High: w(22), Hit: hit}
		f.audio.publish(a, time.Now(), f.audio.generation)
		f.frames = f.Render(float64(i) / 30)
		if i < 150 {
			continue
		}
		v := f.frames[1]
		independent = independent || v[23] > 220 && v[24] < 60
		for _, n := range slots {
			lo[n] = min(lo[n], int(v[n-1]))
			hi[n] = max(hi[n], int(v[n-1]))
		}
	}
	for _, n := range slots {
		t.Logf("A%03d ordinary light: %d..%d", n, lo[n], hi[n])
		need := 248
		if n == 8 || n == 27 {
			need = 205
		}
		if lo[n] > 6 || hi[n] < need {
			t.Errorf("insufficient groove at A%d: %d..%d", n, lo[n], hi[n])
		}
	}
	if !independent || f.start != start || f.manual.leases[headManual].token != t1 {
		t.Fatal("not independent or lease restarted")
	}
	spec, _ := f.fixtureManualSpec(map[string]any{"universe": 1, "address": 16, "profile": headManual.Profile})
	f.audio.publish(audioSnapshot{Enabled: true, Available: true, State: "listening", Hit: 1}, time.Now().Add(-time.Second), f.audio.generation)
	if f.manualAudioStatus(spec, "manual", true)["white"].Phase != "waiting" {
		t.Fatal("stale hit tracked")
	}
	if _, ok := liveManualAudioLevel(audioSnapshot{Enabled: true, Available: true, State: "paused", Hit: 1}, "hit"); ok {
		t.Fatal("paused hit consumed")
	}
	if v, ok := liveManualAudioLevel(audioSnapshot{Enabled: true, Available: true, State: "silent", Hit: 1}, "hit"); !ok || v != 0 {
		t.Fatal("silence is not a pulse")
	}
	if v, ok := liveManualAudioLevel(audioSnapshot{Enabled: true, Available: true, State: "listening", Bass: 1, Hit: 0}, "hit"); !ok || v != 0 {
		t.Fatal("bass invented a hit")
	}
}
func TestScopedSourceSteadyAndNoiseStaySteady(t *testing.T) {
	for _, in := range []float64{0, .02, .44, .84} {
		r := manualSourceResponse{source: "mid"}
		lo, hi := 1., 0.
		for i := 0; i < 360; i++ {
			v := r.next(in+.004*math.Sin(float64(i)), 1./30)
			if i > 120 {
				lo = math.Min(lo, v)
				hi = math.Max(hi, v)
			}
		}
		if hi-lo > .013 || in < .025 && hi > 0 {
			t.Fatalf("noise/tone was pumped: %v %v", lo, hi)
		}
	}
	r := manualSourceResponse{source: "hit"}
	if r.next(1, 1./30) != 1 {
		t.Fatal("onset missing")
	}
	for i := 0; i < 30; i++ {
		r.next(0, 1./30)
	}
	if r.next(0, 1./30) != 0 {
		t.Fatal("onset did not release")
	}
}
