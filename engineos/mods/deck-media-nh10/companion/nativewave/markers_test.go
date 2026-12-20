package nativewave

import (
	"encoding/binary"
	"math"
	"testing"
)

func TestMarkersKeepPadSlotsAndColors(t *testing.T) {
	o := Overview{SampleRate: 48000, TrackSamples: 240000}
	cues := binary.BigEndian.AppendUint64(nil, 2)
	cues = append(cues, 0)
	cues = binary.BigEndian.AppendUint64(cues, math.Float64bits(-1))
	cues = append(cues, 0, 0, 0, 0, 3, 'P', 'a', 'd')
	cues = binary.BigEndian.AppendUint64(cues, math.Float64bits(48000))
	cues = append(cues, 255, 239, 129, 48)
	loops := binary.LittleEndian.AppendUint64(nil, 1)
	loops = append(loops, 0)
	for _, at := range []float64{48000, 96000} {
		loops = binary.LittleEndian.AppendUint64(loops, math.Float64bits(at))
	}
	loops = append(loops, 1, 1, 255, 21, 113, 226)
	got := markers(o, qPack(t, cues), loops)
	if len(got) != 2 || got[0] != (Marker{2, 1000, 0, "#EF8130"}) || got[1] != (Marker{1, 1000, 2000, "#1571E2"}) {
		t.Fatal(got)
	}
	if len(markers(o, qPack(t, cues[:10]), loops[:9])) != 0 {
		t.Fatal("accepted truncated slots")
	}
}
