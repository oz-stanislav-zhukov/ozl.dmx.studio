package deckdisplayobserver

import (
	"bytes"
	"compress/zlib"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"math"
	"testing"
)

func syntheticTrack(samples uint64) []byte {
	track := make([]byte, 68)
	binary.BigEndian.PutUint64(track[0:8], math.Float64bits(48_000))
	binary.BigEndian.PutUint64(track[8:16], samples)
	return track
}

func syntheticWave(step float64, peaks []byte) []byte {
	wave := make([]byte, 24, 27+len(peaks))
	count := uint64(len(peaks) / 3)
	binary.BigEndian.PutUint64(wave[:8], count)
	binary.BigEndian.PutUint64(wave[8:16], count)
	binary.BigEndian.PutUint64(wave[16:24], math.Float64bits(step))
	wave = append(wave, peaks...)
	return append(wave, 0, 0, 0)
}

func qtFixture(t *testing.T, raw []byte) []byte {
	t.Helper()
	var b bytes.Buffer
	var n [4]byte
	binary.BigEndian.PutUint32(n[:], uint32(len(raw)))
	b.Write(n[:])
	z := zlib.NewWriter(&b)
	if _, err := z.Write(raw); err != nil {
		t.Fatal(err)
	}
	if err := z.Close(); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

func TestWaveformWire(t *testing.T) {
	bands := []byte{1, 17, 255, 10, 12, 78, 42, 86, 115, 9, 71, 43}
	track := qtFixture(t, syntheticTrack(96_000))
	overview := qtFixture(t, syntheticWave(24_000, bands))
	got, err := DecodeOverview(2, "generation-2", track, overview)
	if err != nil {
		t.Fatal(err)
	}
	if got.DurationMS != 2000 || got.BinsPerSecond != 2 || got.SourceID != "local:2" ||
		got.Deck != 2 || got.Encoding != "uint8" || !bytes.Equal(got.Bands, bands) {
		t.Fatalf("unexpected display data: %+v", got)
	}
	b, err := json.Marshal(got)
	if err != nil || !bytes.Contains(b, []byte(base64.StdEncoding.EncodeToString(bands))) {
		t.Fatalf("base64 bands missing from wire JSON: %q (%v)", b, err)
	}
}

func TestRejectMalformedOrWrongTrack(t *testing.T) {
	track := qtFixture(t, syntheticTrack(96_000))
	wave := syntheticWave(24_000, []byte{1, 2, 3, 4, 5, 6, 7, 8, 9, 8, 7, 6})
	valid := qtFixture(t, wave)
	for _, tc := range []struct {
		name        string
		deck        int
		gen         string
		track, wave []byte
	}{
		{"wrong slot", 3, "asset-123", track, valid},
		{"invalid revision", 1, "../../../bad", track, valid},
		{"wrong track time", 1, "asset-123", qtFixture(t, syntheticTrack(480_000)), valid},
		{"broken zlib", 1, "asset-123", track, valid[:len(valid)-3]},
		{"incomplete bands", 1, "asset-123", track, qtFixture(t, wave[:len(wave)-1])},
		{"invalid step", 1, "asset-123", track, qtFixture(t, syntheticWave(math.NaN(), []byte{1, 2, 3}))},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := DecodeOverview(tc.deck, tc.gen, tc.track, tc.wave); err == nil {
				t.Fatal("invalid native payload was accepted")
			}
		})
	}
}

func TestArtwork(t *testing.T) {
	img := image.NewRGBA(image.Rect(0, 0, 2, 2))
	img.Set(0, 0, color.White)
	var b bytes.Buffer
	if err := png.Encode(&b, img); err != nil {
		t.Fatal(err)
	}
	data := b.Bytes()
	if typ, err := ValidateArtwork(data); err != nil || typ != "image/png" {
		t.Fatalf("valid cover not accepted: %s, %v", typ, err)
	}
	if _, err := ValidateArtwork(data[:37]); err == nil {
		t.Fatal("partial PNG accepted")
	}
	if _, err := ValidateArtwork([]byte("<svg xmlns='http://www.w3.org/2000/svg'/>")); err == nil {
		t.Fatal("SVG cover accepted")
	}
}
