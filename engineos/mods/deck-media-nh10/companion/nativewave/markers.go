package nativewave

import (
	"encoding/binary"
	"fmt"
	"math"
)

type Marker struct {
	Slot, Start, End int
	Color            string
}

// Engine saves hot cues in a compressed big-endian table. The loop table
// is uncompressed and little-endian. Each slot starts with a length-prefixed label.
func markers(o Overview, cues, loops []byte) []Marker {
	var out []Marker
	parse := func(data []byte, order binary.ByteOrder, size int) {
		if len(data) < 8 || order.Uint64(data) > 8 {
			return
		}
		count := int(order.Uint64(data))
		data = data[8:]
		for i := 1; i <= count; i++ {
			if len(data) == 0 {
				return
			}
			skip := 1 + int(data[0])
			if skip+size > len(data) {
				return
			}
			v := data[skip : skip+size]
			data = data[skip+size:]
			start := math.Float64frombits(order.Uint64(v))
			if !finite(start) || start == -1 || start > float64(o.TrackSamples) {
				continue
			}
			ms := func(x float64) int { return int(math.Round(math.Max(x, 0) * 1000 / o.SampleRate)) }
			m := Marker{Slot: i, Start: ms(start), Color: fmt.Sprintf("#%X", v[size-3:])}
			if size == 22 {
				end := math.Float64frombits(order.Uint64(v[8:]))
				if v[16] != 1 || v[17] != 1 || !finite(end) || end > float64(o.TrackSamples) || ms(end) <= m.Start {
					continue
				}
				m.End = ms(end)
			}
			out = append(out, m)
		}
	}
	if raw, err := qUncompress(cues, 8192); err == nil {
		parse(raw, binary.BigEndian, 12)
	}
	parse(loops, binary.LittleEndian, 22)
	return out
}
