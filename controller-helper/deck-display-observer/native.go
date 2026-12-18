// Package deckdisplayobserver decodes an already selected track's saved display
// data. It does not open files, access a library or start an HTTP listener.
package deckdisplayobserver

import (
	"bytes"
	"compress/zlib"
	"encoding/binary"
	"errors"
	"fmt"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"math"
	"regexp"
	"strconv"
)

const (
	maxBins      = 180_000
	maxArtBytes  = 1 << 20
	maxArtSide   = 2048
	trackDataMax = 68
	overviewMax  = 27 + 3*maxBins
	maxDuration  = 86_400_000
)

var generationPattern = regexp.MustCompile("^[A-Za-z0-9_-]{8,80}$")

// WaveformV1 is a compact, real RGB overview, not PCM or a generated demo.
// encoding/json serializes Bands as base64 interleaved low/mid/high bytes.
type WaveformV1 struct {
	Version       int     `json:"version"`
	Deck          int     `json:"deck"`
	SourceID      string  `json:"sourceId"`
	Generation    string  `json:"generation"`
	DurationMS    float64 `json:"durationMs"`
	BinsPerSecond float64 `json:"binsPerSecond"`
	Encoding      string  `json:"encoding"`
	Bands         []byte  `json:"bands"`
}

// DecodeOverview accepts the loaded track's paired TrackData and
// OverviewWaveFormData Qt-compressed fields. The caller must verify row identity
// and generation before requesting and after processing those fields.
func DecodeOverview(deck int, generation string, trackData, overview []byte) (WaveformV1, error) {
	var result WaveformV1
	if deck < 1 || deck > 2 || !generationPattern.MatchString(generation) {
		return result, errors.New("invalid deck or generation")
	}
	track, err := unpack(trackData, trackDataMax)
	if err != nil || (len(track) != 44 && len(track) != 68) {
		return result, errors.New("invalid track analysis header")
	}
	sampleRate := beFloat(track[:8])
	samples := binary.BigEndian.Uint64(track[8:16])
	if !finite(sampleRate) || sampleRate < 8000 || sampleRate > 384000 ||
		samples == 0 || float64(samples)/sampleRate*1000 > maxDuration {
		return result, errors.New("invalid track analysis timing")
	}

	wave, err := unpack(overview, overviewMax)
	if err != nil || len(wave) < 30 {
		return result, errors.New("invalid saved overview header")
	}
	logical := binary.BigEndian.Uint64(wave[:8])
	count := binary.BigEndian.Uint64(wave[8:16])
	samplesPerBin := beFloat(wave[16:24])
	if count == 0 || count > maxBins || logical < count ||
		!finite(samplesPerBin) || samplesPerBin <= 0 || uint64(len(wave)) != 27+3*count {
		return result, errors.New("invalid saved overview bins")
	}
	duration := float64(samples) / sampleRate * 1000
	binsPerSecond := sampleRate / samplesPerBin
	expectedBins := float64(samples) / samplesPerBin
	if !finite(binsPerSecond) || binsPerSecond <= 0 ||
		math.Abs(float64(count)-expectedBins) > 1.000001 {
		return result, errors.New("saved overview timing does not match loaded track")
	}

	return WaveformV1{
		Version: 1, Deck: deck, SourceID: "local:" + strconv.Itoa(deck),
		Generation: generation, DurationMS: duration, BinsPerSecond: binsPerSecond,
		Encoding: "uint8", Bands: bytes.Clone(wave[24 : 24+3*int(count)]),
	}, nil
}

// ValidateArtwork returns the MIME type only after bounded full decoding. The
// caller supplies an image from the exact currently matched library row.
func ValidateArtwork(data []byte) (string, error) {
	if len(data) == 0 || len(data) > maxArtBytes {
		return "", errors.New("artwork is missing or exceeds the byte limit")
	}
	cfg, format, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || (format != "jpeg" && format != "png") ||
		cfg.Width < 1 || cfg.Height < 1 || cfg.Width > maxArtSide || cfg.Height > maxArtSide {
		return "", errors.New("invalid or oversized JPEG/PNG artwork")
	}
	if _, decoded, err := image.Decode(bytes.NewReader(data)); err != nil || decoded != format {
		return "", errors.New("artwork does not decode")
	}
	return "image/" + format, nil
}

func unpack(blob []byte, limit int) ([]byte, error) {
	if len(blob) < 5 || len(blob) > limit+4096 {
		return nil, errors.New("invalid compressed size")
	}
	size := uint64(binary.BigEndian.Uint32(blob[:4]))
	if size == 0 || size > uint64(limit) {
		return nil, errors.New("invalid expanded size")
	}
	zr, err := zlib.NewReader(bytes.NewReader(blob[4:]))
	if err != nil {
		return nil, fmt.Errorf("invalid compressed analysis: %w", err)
	}
	defer zr.Close()
	out, err := io.ReadAll(io.LimitReader(zr, int64(size)+1))
	if err != nil || uint64(len(out)) != size {
		return nil, errors.New("compressed analysis length mismatch")
	}
	return out, nil
}

func beFloat(p []byte) float64 { return math.Float64frombits(binary.BigEndian.Uint64(p)) }
func finite(v float64) bool    { return !math.IsNaN(v) && !math.IsInf(v, 0) }
