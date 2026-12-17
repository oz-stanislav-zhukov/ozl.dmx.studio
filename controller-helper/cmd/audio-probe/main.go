package main

import (
	"encoding/json"
	"fmt"
	"github.com/Cd1s/EngineX-OS/docs/mods/src/audiotap"
	"math"
	"os"
	"time"
)

func main() {
	if err := probe(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
func probe() error {
	r, err := audiotap.OpenTap4("")
	if err != nil {
		return err
	}
	defer r.Close()
	before := r.Status()
	if !before.WriterAlive {
		return fmt.Errorf("tap writer is not alive")
	}
	if err := r.TryArm(); err != nil {
		return err
	}
	var sums, peaks [4]float64
	frames := 0
	buf := make([]float32, 4096*4)
	ticker := time.NewTicker(10 * time.Millisecond)
	defer ticker.Stop()
	for i := 0; i < 200; i++ {
		<-ticker.C
		r.Heartbeat()
		n := r.ReadAvailable(buf, 4096)
		for f := 0; f < n; f++ {
			for ch := 0; ch < 4; ch++ {
				v := float64(buf[f*4+ch])
				sums[ch] += v * v
				peaks[ch] = math.Max(peaks[ch], math.Abs(v))
			}
		}
		frames += n
	}
	rms := [4]float64{}
	if frames > 0 {
		for ch := range rms {
			rms[ch] = math.Sqrt(sums[ch] / float64(frames))
		}
	}
	return json.NewEncoder(os.Stdout).Encode(map[string]any{"before": before, "after": r.Status(), "frames": frames, "rms": rms, "peak": peaks, "dmxActions": false})
}
