package dmxstudio

import (
	"math"
	"testing"
	"time"
)

func TestMotorAccelerationAndQuantization(t *testing.T) {
	p, v := 32768.0, 0.0
	speed, dt := 45.0*256, 1.0/30
	for i := 0; i < 300; i++ {
		target := 55000.0
		if i > 150 {
			target = 10000
		}
		prev, oldV := p, v
		p, v = motorStep(p, v, target, speed, dt)
		if math.Abs(v) > speed+1e-6 || math.Abs(v-oldV) > speed*3*dt+1e-6 || math.Abs(p-prev) > speed*dt+1e-6 {
			t.Fatal("motor speed/acceleration exceeded")
		}
	}
	b := 128
	for _, p := range []float64{128.49, 128.51, 128.45, 128.6, 128.4} {
		b = motorByte(p*256, b)
		if b != 128 {
			t.Fatal("quantization chatter")
		}
	}
	if motorByte(129*256, b) != 129 {
		t.Fatal("intentional movement suppressed")
	}
}

func TestMotorCommandsIndependentOfHits(t *testing.T) {
	a, b := showFeature(t), showFeature(t)
	for _, f := range []*Feature{a, b} {
		f.Config["showStyle"] = "balanced"
		f.Config["musicMode"] = "audio"
	}
	for i := 1; i <= 60; i++ {
		for j, f := range []*Feature{a, b} {
			level := float64(j)
			f.audio.publish(audioSnapshot{Available: true, Enabled: true, Level: level, Response: level, Hit: level, Mid: level}, time.Now(), f.audio.generation)
		}
		x, y := a.Render(float64(i) / 30)[1], b.Render(float64(i) / 30)[1]
		for _, ch := range []int{0, 1, 15, 16, 19, 20} {
			if x[ch] != y[ch] {
				t.Fatal("audio changed motor targets")
			}
		}
	}
}

func TestDeckTelemetryCopyAndStale(t *testing.T) {
	now := time.Now()
	f := &Feature{decks: []deckSnapshot{{Deck: 1, Playing: true}, {Deck: 2, ObservedAgeMS: 2000}}, decksAt: now}
	decks, age := f.deckTelemetry(now)
	if age != 0 || decks[0].Stale || !decks[1].Stale {
		t.Fatal("wrong deck freshness")
	}
	decks[0].Playing = false
	if !f.decks[0].Playing {
		t.Fatal("cache alias")
	}
	decks, age = f.deckTelemetry(now.Add(2 * time.Second))
	if age != 2000 || !decks[0].Stale {
		t.Fatal("old telemetry shown fresh")
	}
}

func TestBekboesPanMechanicalCap(t *testing.T) {
	f := showFeature(t)
	f.Config["pan"], f.Config["width"], f.Config["musicMode"] = 65535.0, 65535.0, "off"
	if value := f.Render(1)[1][15]; value != 235 {
		t.Fatalf("manual BEK pan=%d, want235", value)
	}
	f.Config["musicMode"], f.Config["showStyle"] = "beat", "energetic"
	for i := 0; i < 300; i++ {
		if f.Render(float64(i) / 30)[1][15] > 235 {
			t.Fatal("show exceeded BEK pan cap")
		}
	}
}
