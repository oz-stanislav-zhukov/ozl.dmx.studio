// Package nativewave reads saved Engine overview analysis. It never decodes an
// audio file, reads Engine process memory, or reconstructs samples from beats.
package nativewave

import (
	"bytes"
	"compress/zlib"
	"encoding/binary"
	"errors"
	"io"
	"math"
)

const (
	MaxTrackBlob = 4096
	MaxWaveBlob  = 8 << 20
	MaxBins      = 2 << 20
)

var ErrAnalysis = errors.New("invalid or unsupported Engine overview analysis")

// Overview contains actual persisted low, mid, high byte triples in that
// order. Track duration and measured coverage differ for some stock exports.
type Overview struct {
	SampleRate    float64
	TrackSamples  uint64
	SamplesPerBin float64
	Bands         []byte
}

func (o Overview) DurationMS() float64 { return float64(o.TrackSamples) * 1000 / o.SampleRate }
func (o Overview) CoverageMS() float64 {
	return float64(len(o.Bands)/3) * o.SamplesPerBin * 1000 / o.SampleRate
}
func (o Overview) BinsPerSecond() float64 { return o.SampleRate / o.SamplesPerBin }

func finite(v float64) bool { return !math.IsNaN(v) && !math.IsInf(v, 0) }

// Engine uses Qt qCompress: a big-endian length followed by one zlib member.
func qUncompress(blob []byte, limit int) ([]byte, error) {
	if len(blob) < 5 || len(blob) > limit {
		return nil, ErrAnalysis
	}
	want := int(binary.BigEndian.Uint32(blob[:4]))
	if want <= 0 || want > limit {
		return nil, ErrAnalysis
	}
	data := bytes.NewReader(blob[4:])
	reader, err := zlib.NewReader(data)
	if err != nil {
		return nil, ErrAnalysis
	}
	raw, err := io.ReadAll(io.LimitReader(reader, int64(want)+1))
	closeErr := reader.Close()
	if err != nil || closeErr != nil || len(raw) != want || data.Len() != 0 {
		return nil, ErrAnalysis
	}
	return raw, nil
}

// DecodeOverview accepts the Engine trackData and overviewWaveFormData formats
// implemented by the version-matched EngineX display reader. The final triple
// in the persisted waveform is an end marker, not an amplitude sample.
func DecodeOverview(trackBlob, overviewBlob []byte) (Overview, error) {
	track, err := qUncompress(trackBlob, MaxTrackBlob)
	if err != nil || (len(track) != 44 && len(track) != 68) {
		return Overview{}, fail(OutcomeTrackFormat)
	}
	sampleRate := math.Float64frombits(binary.BigEndian.Uint64(track[:8]))
	samples := binary.BigEndian.Uint64(track[8:16])
	if !finite(sampleRate) || sampleRate < 8_000 || sampleRate > 384_000 ||
		samples == 0 || samples > uint64(sampleRate*86400) {
		return Overview{}, fail(OutcomeTrackFormat)
	}

	wave, err := qUncompress(overviewBlob, MaxWaveBlob)
	if err != nil || len(wave) < 30 {
		return Overview{}, fail(OutcomeWaveFormat)
	}
	logical := binary.BigEndian.Uint64(wave[:8])
	count := binary.BigEndian.Uint64(wave[8:16])
	step := math.Float64frombits(binary.BigEndian.Uint64(wave[16:24]))
	if count < 2 || count > MaxBins || logical < count || !finite(step) ||
		step <= 0 || uint64(len(wave)) != 27+count*3 {
		return Overview{}, fail(OutcomeWaveFormat)
	}
	out := Overview{SampleRate: sampleRate, TrackSamples: samples, SamplesPerBin: step,
		Bands: append([]byte(nil), wave[24:24+count*3]...)}
	span, duration := out.CoverageMS(), out.DurationMS()
	wholeSecond := math.Floor(duration/1000) * 1000
	roundedOverview := math.Abs(span-wholeSecond) <= 1000/sampleRate
	if !finite(span) || span <= 0 || (!roundedOverview && math.Abs(span-duration) > 100) {
		return Overview{}, fail(OutcomeCoverage)
	}
	return out, nil
}
