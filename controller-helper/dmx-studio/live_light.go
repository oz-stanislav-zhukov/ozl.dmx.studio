package dmxstudio

import (
	"encoding/base64"
	"math"
)

// Live light for the NY27 stage (owner's request 2026-12-21): the last frames
// that really went out, so Studio can pass them to the site at the output
// rate although it reads the status ten times a second. Only the patched
// part of universe 1, and only while the output runs. Read only.
const liveLightKeep = 12

type liveFrame struct {
	seq  uint64
	at   float64
	data []byte
}

type liveLight struct {
	seq  uint64
	ring [liveLightKeep]liveFrame
}

// Called with f.mu held, after a frame was sent.
func (f *Feature) keepLiveLight(now float64) {
	frame := f.frames[1]
	used := 0
	patch, _ := objects(f.Config["patch"])
	for _, fx := range patch {
		if int(num(fx["universe"])) != 1 {
			continue
		}
		size := 1
		if channels, ok := f.customProfiles[pyStr(fx["profile"])]; ok {
			size = len(channels)
		}
		used = max(used, int(num(fx["address"]))+size-1)
	}
	used = min(used, len(frame))
	if used <= 0 {
		return
	}
	f.live.seq++
	slot := &f.live.ring[f.live.seq%liveLightKeep]
	slot.seq, slot.at = f.live.seq, now
	slot.data = append(slot.data[:0], frame[:used]...)
}

// Called with f.mu held: [seq, ms ago, base64 bytes] oldest first.
func (f *Feature) liveLightStatus(now float64) any {
	if !f.Running || f.live.seq == 0 {
		return nil
	}
	rows := make([]any, 0, liveLightKeep)
	from := uint64(1)
	if f.live.seq > liveLightKeep {
		from = f.live.seq - liveLightKeep + 1
	}
	for seq := from; seq <= f.live.seq; seq++ {
		slot := f.live.ring[seq%liveLightKeep]
		if slot.seq != seq {
			continue
		}
		ago := math.Max(0, math.Round((now-slot.at)*1000))
		rows = append(rows, []any{seq, ago, base64.StdEncoding.EncodeToString(slot.data)})
	}
	return rows
}
