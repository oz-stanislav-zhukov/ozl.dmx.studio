package dmxstudio

import (
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"math"
	"strconv"
	"sync"
	"time"
)

// The party's sound for the NY27 stage (owner's request 2026-12-21): the
// Engine master tap, kept as plain 16-bit stereo only while Studio asks for
// it, so nothing is copied when nobody listens. Studio reads it by action.
const (
	liveSoundKeep = 4               // seconds held
	liveSoundWant = 3 * time.Second // a reader keeps it on this long
	liveSoundMost = 1               // seconds in one answer
)

type liveSound struct {
	mu   sync.Mutex
	want time.Time
	rate uint32
	ring []int16 // interleaved left, right
	next uint64  // frames written so far
}

func (s *liveSound) wanted(now time.Time) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return now.Sub(s.want) < liveSoundWant
}

// push takes frames of the tap buffer: 4 interleaved channels, master first.
func (s *liveSound) push(samples []float32, frames int, rate uint32) {
	if frames <= 0 || len(samples) < frames*4 {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	size := int(rate) * liveSoundKeep
	if s.rate != rate || len(s.ring) != size*2 {
		s.rate, s.ring, s.next = rate, make([]int16, size*2), 0
	}
	for i := 0; i < frames; i++ {
		at := int(s.next%uint64(size)) * 2
		s.ring[at] = pcm16(samples[i*4])
		s.ring[at+1] = pcm16(samples[i*4+1])
		s.next++
	}
}

func pcm16(v float32) int16 {
	return int16(math.Round(math.Max(-1, math.Min(1, float64(v))) * 32767))
}

// read gives the frames after `after`; a new or lost reader starts 0.3 s back.
func (s *liveSound) read(after uint64, now time.Time) map[string]any {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.want = now
	size := uint64(len(s.ring) / 2)
	if size == 0 || s.next == 0 {
		return map[string]any{"rate": 0, "from": 0, "next": 0, "data": ""}
	}
	from := after
	if after == 0 || after > s.next || s.next-after >= size {
		back := uint64(s.rate) * 3 / 10
		from = 0
		if s.next > back {
			from = s.next - back
		}
	}
	count := s.next - from
	if most := uint64(s.rate) * liveSoundMost; count > most {
		count = most
	}
	out := make([]byte, count*4)
	for i := uint64(0); i < count; i++ {
		at := int((from+i)%size) * 2
		binary.LittleEndian.PutUint16(out[i*4:], uint16(s.ring[at]))
		binary.LittleEndian.PutUint16(out[i*4+2:], uint16(s.ring[at+1]))
	}
	return map[string]any{"rate": s.rate, "from": from, "next": from + count, "data": base64.StdEncoding.EncodeToString(out)}
}

func (f *Feature) liveSoundAction(req map[string]any) (any, error) {
	// Actions keep numbers as json.Number.
	var after uint64
	switch v := req["after"].(type) {
	case json.Number:
		after, _ = strconv.ParseUint(v.String(), 10, 64)
	case float64:
		if v > 0 && v < 1<<52 {
			after = uint64(v)
		}
	}
	return f.sound.read(after, time.Now()), nil
}
