package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"math"
	"net/http"
	"regexp"
	"strconv"
	"time"
)

var mediaRoute = regexp.MustCompile(`^/api/operator/media/([1-4])/([A-Za-z0-9_-]{1,64})/(artwork|waveform)$`)

type mediaGrant struct {
	source        string
	age, duration float64
	epoch         uint64
	expires       time.Time
}

type wavePacket struct {
	Version       int      `json:"version"`
	Deck          int      `json:"deck"`
	SourceID      string   `json:"sourceId"`
	Generation    string   `json:"generation"`
	DurationMS    float64  `json:"durationMs"`
	BinsPerSecond float64  `json:"binsPerSecond"`
	Encoding      string   `json:"encoding"`
	Kind          string   `json:"kind,omitempty"`
	CoverageMS    *float64 `json:"coverageMs,omitempty"`
	Peaks         []int    `json:"peaks,omitempty"`
	RMS           []int    `json:"rms,omitempty"`
	Bands         string   `json:"bands,omitempty"`
}

func mediaKey(deck int, generation, kind string) string {
	return strconv.Itoa(deck) + "/" + generation + "/" + kind
}

func (g *gateway) media(w http.ResponseWriter, r *http.Request, s *operatorSession) bool {
	m := mediaRoute.FindStringSubmatch(r.URL.Path)
	if m == nil {
		return false
	}
	id, _ := strconv.Atoi(m[1])
	key := mediaKey(id, m[2], m[3])
	g.mu.Lock()
	grant := s.assets[key]
	now := g.now()
	ok := g.active == s && now.Before(s.expires) && now.Before(grant.expires)
	g.mu.Unlock()
	if !ok {
		problem(w, http.StatusNotFound, "media_not_current")
		return true
	}
	data, mime, err := g.bridge.media(r.Context(), id, m[2], m[3], grant)
	if err != nil {
		problem(w, http.StatusNotFound, "media_not_current")
		return true
	}
	// A late response does not survive a successful poll for a different track
	// or a session replacement, even if the response began when still allowed.
	g.mu.Lock()
	again := s.assets[key]
	now = g.now()
	ok = g.active == s && now.Before(s.expires) && now.Before(again.expires) &&
		again.source == grant.source && again.duration == grant.duration && again.epoch == grant.epoch
	g.mu.Unlock()
	if !ok {
		problem(w, http.StatusNotFound, "media_not_current")
		return true
	}
	w.Header().Set("Content-Type", mime)
	_, _ = w.Write(data)
	return true
}

func (b *localBridge) media(ctx context.Context, deck int, generation, kind string, grant mediaGrant) ([]byte, string, error) {
	limit, accept := 1<<20, "image/png, image/jpeg"
	if kind == "waveform" {
		limit, accept = 2<<20, "application/json"
	}
	data, typ, err := b.request(ctx, "/api/engine-media/"+mediaKey(deck, generation, kind), accept, nil, limit)
	if err != nil {
		return nil, "", err
	}
	if kind == "artwork" {
		if typ != "image/png" && typ != "image/jpeg" {
			return nil, "", errInvalidWire
		}
		d, format, err := image.DecodeConfig(bytes.NewReader(data))
		if err != nil || "image/"+format != typ || d.Width < 1 || d.Height < 1 || d.Width > 2048 || d.Height > 2048 {
			return nil, "", errInvalidWire
		}
		return data, typ, nil
	}
	if typ != "application/json" {
		return nil, "", errInvalidWire
	}
	packet, err := readWavePacket(data)
	if err != nil || packet.Deck != deck || packet.Generation != generation ||
		packet.SourceID != grant.source || !packet.valid(grant.duration) {
		return nil, "", errInvalidWire
	}
	safe, err := json.Marshal(packet)
	return safe, typ, err
}

func readWavePacket(data []byte) (wavePacket, error) {
	var p wavePacket
	fields, err := strictObject(data)
	if err != nil {
		return p, err
	}
	for k := range fields {
		switch k {
		case "version", "deck", "sourceId", "generation", "durationMs", "binsPerSecond", "encoding", "bands", "peaks", "rms", "kind", "coverageMs":
		default:
			return p, errInvalidWire
		}
	}
	_, kind := fields["kind"]
	_, coverage := fields["coverageMs"]
	if kind != coverage || decodeStrict(data, &p) != nil ||
		kind && (p.Kind != "native-overview" || p.CoverageMS == nil) {
		return p, errInvalidWire
	}
	return p, nil
}

func (p wavePacket) valid(advertisedDuration float64) bool {
	if p.Version != 1 || p.Encoding != "uint8" || p.SourceID != localDeckSource(p.Deck) ||
		!interval(p.DurationMS, 1, 21600000) || !interval(p.BinsPerSecond, 0, 160) || p.BinsPerSecond == 0 {
		return false
	}
	coverage := p.DurationMS
	switch p.Kind {
	case "native-overview":
		if p.CoverageMS == nil || !interval(*p.CoverageMS, 1, 21600100) || !interval(advertisedDuration, 1, 21600000) ||
			math.Abs(advertisedDuration-p.DurationMS) > 250 || p.Bands == "" || len(p.Peaks) != 0 || len(p.RMS) != 0 {
			return false
		}
		coverage = *p.CoverageMS
		// Actual recorded extent can be up to 100 ms from the track clock or
		// Engine's exact preceding whole second. No inferred tail amplitudes.
		if math.Abs(coverage-p.DurationMS) > 100 &&
			math.Abs(coverage-math.Floor(p.DurationMS/1000)*1000) > 0.125 {
			return false
		}
	case "":
		if p.CoverageMS != nil || p.BinsPerSecond < 1 {
			return false
		}
	default:
		return false
	}
	spannedBins := coverage / 1000 * p.BinsPerSecond
	want := int(math.Ceil(spannedBins))
	const maxBins = 180000
	if p.Kind == "native-overview" && (want < 2 || want > maxBins) {
		return false
	}
	validCount := func(n int) bool { return n >= 2 && n <= maxBins && n >= want-1 && n <= want+1 }
	count := len(p.Peaks)
	if p.Bands != "" {
		if len(p.Bands)%4 != 0 || len(p.Bands) > maxBins*4 {
			return false
		}
		decoded, err := base64.RawStdEncoding.Strict().DecodeString(p.Bands)
		if err != nil || len(decoded) != len(p.Bands)/4*3 || count != 0 && count != len(decoded)/3 {
			return false
		}
		count = len(decoded) / 3
	}
	if !validCount(count) || len(p.RMS) != 0 && len(p.RMS) != count ||
		p.Kind == "native-overview" && math.Abs(float64(count)-spannedBins) > float64(count)*1e-6 {
		return false
	}
	for _, values := range [][]int{p.Peaks, p.RMS} {
		for _, v := range values {
			if v < 0 || v > 255 {
				return false
			}
		}
	}
	return true
}
