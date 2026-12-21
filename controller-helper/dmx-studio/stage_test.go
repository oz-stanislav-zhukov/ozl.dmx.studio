package dmxstudio

import (
	"math"
	"os"
	"testing"
	"time"
)

// A four-on-the-floor kick at 128 BPM lights the owner's rig through Stage.
func TestStageLightsAKickTrack(t *testing.T) {
	config, err := os.ReadFile(os.Getenv("STAGE_CONFIG"))
	if err != nil {
		t.Skip("STAGE_CONFIG not set")
	}
	s, err := NewStage(config)
	if err != nil {
		t.Fatal(err)
	}
	const rate = 48000
	chunk := make([]float32, 480*2)
	lit, sum := 0, 0
	for step := 0; step < 1500; step++ { // 15 s
		for i := 0; i < 480; i++ {
			sec := float64(step*480+i) / rate
			phase := math.Mod(sec*128/60, 1)
			v := float32(.9*math.Exp(-phase*9)*math.Sin(2*math.Pi*55*sec) + .2*math.Sin(2*math.Pi*1200*sec))
			chunk[i*2], chunk[i*2+1] = v, v
		}
		s.Push(chunk, rate)
		sec := float64(step+1) * .01
		s.Clock(sec*128/60, 128, sec*1000, true)
		time.Sleep(time.Millisecond)
		if step%10 == 0 {
			f := s.Frame()
			n := 0
			for _, b := range f[:55] {
				n += int(b)
			}
			sum += n
			if f[2] > 0 { // Spider master
				lit++
			}
		}
	}
	t.Logf("section %s, frames with Spider lit %d/150, byte sum %d", s.Section(), lit, sum)
	if lit == 0 {
		t.Fatal("the Spider never lit")
	}
}
