package ny27nowplaying

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"math"
	"mime"
	"net/http"
	"strconv"
	"strings"
)

const tempoCapability = "X-NY27-Now-Playing-Telemetry"

type deckTempoRequest struct{}

// WithDeckTempo only requests additional verified observations inside the
// publisher. It is not authentication and cannot enable the publisher.
func WithDeckTempo(ctx context.Context) context.Context {
	return context.WithValue(ctx, deckTempoRequest{}, true)
}

func WantsDeckTempo(ctx context.Context) bool { return ctx.Value(deckTempoRequest{}) == true }

func publicNumber(p *float64, lo, hi float64) *float64 {
	if p == nil || math.IsNaN(*p) || math.IsInf(*p, 0) || *p < lo || *p > hi {
		return nil
	}
	value := *p
	if value == 0 {
		value = 0 // Canonical JSON zero, including native negative zero.
	}
	return &value
}

func publicCamelotKey(raw string) string {
	s := strings.ToUpper(strings.TrimSpace(raw))
	if len(s) < 2 || len(s) > 3 || s[len(s)-1] != 'A' && s[len(s)-1] != 'B' {
		return ""
	}
	prefix := s[:len(s)-1]
	n, err := strconv.Atoi(prefix)
	if err != nil || n < 1 || n > 12 || prefix != strconv.Itoa(n) {
		return ""
	}
	return s
}

func acceptedTempo(h http.Header) bool {
	values := h.Values(tempoCapability)
	return len(values) == 1 && values[0] == "1"
}

func legacyTempoFields(res *http.Response) bool {
	const limit = 512
	typ, _, err := mime.ParseMediaType(res.Header.Get("Content-Type"))
	if err != nil || typ != "application/json" || res.ContentLength > limit {
		return false
	}
	body, err := io.ReadAll(io.LimitReader(res.Body, limit+1))
	var doc map[string]string
	return err == nil && len(body) <= limit && json.Unmarshal(body, &doc) == nil &&
		len(doc) == 1 && doc["error"] == "invalid_fields"
}

// Numeric jitter below the displayed hundredth is not a reason to generate
// another public event. Keep exact precision in outgoing JSON, distinguish a
// real zero from a nonzero value and from missing, and keep the usual heartbeat.
func sameNowPlayingBody(before, after []byte) bool {
	if bytes.Equal(before, after) {
		return true
	}
	var a, b wirePayload
	if len(before) > maxWireBytes || len(after) > maxWireBytes ||
		json.Unmarshal(before, &a) != nil || json.Unmarshal(after, &b) != nil ||
		len(a.Decks) != len(b.Decks) || len(a.Decks) == 0 {
		return false
	}
	sameValue := func(x, y *float64) bool {
		if x == nil || y == nil {
			return x == nil && y == nil
		}
		return (*x == 0) == (*y == 0) && math.Round(*x*100) == math.Round(*y*100)
	}
	for i, x := range a.Decks {
		y := b.Decks[i]
		if x.Deck != y.Deck || x.TrackID != y.TrackID || x.Title != y.Title || x.Artist != y.Artist ||
			x.DurationSeconds != y.DurationSeconds || x.CoverKind != y.CoverKind || !bytes.Equal(x.CoverJPEG, y.CoverJPEG) ||
			x.Key != y.Key || !sameValue(x.BPM, y.BPM) || !sameValue(x.PitchPercent, y.PitchPercent) {
			return false
		}
	}
	return true
}
