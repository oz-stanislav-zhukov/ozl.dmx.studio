package bridge

import (
	"bytes"
	"encoding/binary"
	"math"
	"testing"
)

// A 1 s kick-like 60 Hz burst then a 6 kHz hat: low and high land in
// their own bands and bins, 100 bins per second.
func TestDetailBandsFromWAV(t *testing.T) {
	const rate = 44100
	var pcm bytes.Buffer
	for i := 0; i < 2*rate; i++ {
		s := 0.0
		if i < rate/2 {
			s = .8 * math.Sin(2*math.Pi*60*float64(i)/rate)
		} else if i >= rate && i < rate*3/2 {
			s = .5 * math.Sin(2*math.Pi*6000*float64(i)/rate)
		}
		v := int16(s * 32767)
		_ = binary.Write(&pcm, binary.LittleEndian, [2]int16{v, v})
	}
	var w bytes.Buffer
	w.WriteString("RIFF")
	_ = binary.Write(&w, binary.LittleEndian, uint32(36+pcm.Len()))
	w.WriteString("WAVEfmt ")
	for _, v := range []any{uint32(16), uint16(1), uint16(2), uint32(rate), uint32(rate * 4), uint16(4), uint16(16)} {
		_ = binary.Write(&w, binary.LittleEndian, v)
	}
	w.WriteString("data")
	_ = binary.Write(&w, binary.LittleEndian, uint32(pcm.Len()))
	w.Write(pcm.Bytes())
	mono, r, err := decodeWAV(w.Bytes())
	if err != nil || r != rate || len(mono) != 2*rate {
		t.Fatalf("wav decode: %v %d %d", err, r, len(mono))
	}
	bands, n := detailBands(mono, r)
	if n != 200 || len(bands) != 600 {
		t.Fatalf("bins %d", n)
	}
	kick, hat := bands[20*3:20*3+3], bands[120*3:120*3+3]
	if kick[0] < 200 || kick[2] > 60 || hat[2] < 200 || hat[0] > 30 {
		t.Fatalf("bands not separated: kick %v hat %v", kick, hat)
	}
	if silent := bands[80*3 : 80*3+3]; silent[0] > 10 || silent[1] > 10 || silent[2] > 10 {
		t.Fatalf("silence not dark: %v", silent)
	}
}
