package nativewave

import (
	"bytes"
	"compress/zlib"
	"encoding/binary"
	"math"
	"testing"
)

func qPack(t *testing.T, raw []byte) []byte {
	t.Helper()
	var out bytes.Buffer
	if err := binary.Write(&out, binary.BigEndian, uint32(len(raw))); err != nil {
		t.Fatal(err)
	}
	enc := zlib.NewWriter(&out)
	if _, err := enc.Write(raw); err != nil {
		t.Fatal(err)
	}
	if err := enc.Close(); err != nil {
		t.Fatal(err)
	}
	return out.Bytes()
}

func packedAnalysis(t *testing.T, seconds, span float64, bands []byte) ([]byte, []byte) {
	t.Helper()
	const rate = 48000
	track := make([]byte, 68)
	binary.BigEndian.PutUint64(track, math.Float64bits(rate))
	binary.BigEndian.PutUint64(track[8:], uint64(math.Round(seconds*rate)))
	wave := make([]byte, 27+len(bands))
	count := uint64(len(bands) / 3)
	binary.BigEndian.PutUint64(wave, count)
	binary.BigEndian.PutUint64(wave[8:], count)
	binary.BigEndian.PutUint64(wave[16:], math.Float64bits(rate*span/float64(count)))
	copy(wave[24:], bands)
	copy(wave[24+len(bands):], []byte{250, 251, 252})
	return qPack(t, track), qPack(t, wave)
}

func TestNativeOverviewPreservesThreeBandsAndMeasuredSpan(t *testing.T) {
	bands := make([]byte, 1024*3)
	for i := 0; i < 1024; i++ {
		bands[i*3+i%3] = byte(i%193 + 50)
	}
	track, wave := packedAnalysis(t, 1440.735, 1440, bands)
	got, err := DecodeOverview(track, wave)
	if err != nil {
		t.Fatal(err)
	}
	if got.DurationMS() != 1440735 || got.CoverageMS() != 1440000 ||
		got.BinsPerSecond() >= 1 || math.Abs(got.BinsPerSecond()-1024.0/1440) > 1e-12 ||
		!bytes.Equal(got.Bands, bands) {
		t.Fatalf("wrong format, span or channel data: rate=%f count=%d covered %.3f duration %.3f",
			got.BinsPerSecond(), len(got.Bands)/3, got.CoverageMS(), got.DurationMS())
	}
}

func TestNativeOverviewRejectsWrongOrBrokenEnvelopes(t *testing.T) {
	bands := []byte{14, 2, 4, 0, 20, 1, 1, 3, 211}
	goodTrack, goodWave := packedAnalysis(t, 34.29, 34, bands)
	if _, err := DecodeOverview(goodTrack, goodWave); err != nil {
		t.Fatal(err)
	}
	mismatchTrack, mismatchWave := packedAnalysis(t, 34.29, 33, bands)
	for label, tc := range map[string]struct{ track, wave []byte }{
		"truncated":          {goodTrack, goodWave[:len(goodWave)-3]},
		"unsupported suffix": {goodTrack, append(bytes.Clone(goodWave), 0)},
		"truncated track":    {goodTrack[:7], goodWave},
		"wrong span":         {mismatchTrack, mismatchWave},
		"absent":             {goodTrack, nil},
	} {
		t.Run(label, func(t *testing.T) {
			if _, err := DecodeOverview(tc.track, tc.wave); err == nil {
				t.Fatal("broken saved analysis was accepted")
			}
		})
	}
}
