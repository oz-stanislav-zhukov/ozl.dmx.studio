package bridge

import (
	"encoding/json"
	"net/http"
	"strconv"
	"sync"
	"time"
)

// GET /api/light/recent?after=N: the frames the console really sent, taken
// from the status readings this PC gets anyway (no extra console request),
// stamped with this PC's clock. Studio passes them to the NY27 stage.
const liveLightHold = 90

type liveLightFrame struct {
	Seq  uint64 `json:"seq"`
	At   int64  `json:"at"`
	Data string `json:"d"`
}

type liveLightRing struct {
	mu     sync.Mutex
	frames []liveLightFrame
	last   uint64
}

func (l *liveLightRing) take(data []byte) {
	var reading struct {
		LiveLight [][3]json.RawMessage `json:"liveLight"`
	}
	if json.Unmarshal(data, &reading) != nil || len(reading.LiveLight) == 0 {
		return
	}
	now := time.Now().UnixMilli()
	l.mu.Lock()
	defer l.mu.Unlock()
	for _, row := range reading.LiveLight {
		var seq uint64
		var ago float64
		var bytes string
		if json.Unmarshal(row[0], &seq) != nil || json.Unmarshal(row[1], &ago) != nil || json.Unmarshal(row[2], &bytes) != nil || len(bytes) > 700 {
			continue
		}
		if seq+liveLightKeepGap < l.last {
			l.frames, l.last = l.frames[:0], 0 // the helper restarted
		}
		if seq <= l.last {
			continue
		}
		l.last = seq
		l.frames = append(l.frames, liveLightFrame{seq, now - int64(ago), bytes})
	}
	if extra := len(l.frames) - liveLightHold; extra > 0 {
		l.frames = append(l.frames[:0], l.frames[extra:]...)
	}
}

const liveLightKeepGap = 1000

func (l *liveLightRing) serve(w http.ResponseWriter, r *http.Request) {
	after, _ := strconv.ParseUint(r.URL.Query().Get("after"), 10, 64)
	l.mu.Lock()
	out := make([]liveLightFrame, 0, len(l.frames))
	if after > l.last {
		after = 0
	}
	for _, f := range l.frames {
		if f.Seq > after {
			out = append(out, f)
		}
	}
	l.mu.Unlock()
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(map[string]any{"now": time.Now().UnixMilli(), "frames": out})
}
