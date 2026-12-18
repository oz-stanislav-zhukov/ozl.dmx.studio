package ny27nowplaying

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"crypto/tls"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"sync/atomic"
	"time"
	"unicode"
	"unicode/utf8"
)

const (
	EnabledEnv = "NY27_NOW_PLAYING_ENABLED"
	TokenEnv   = "NY27_NOW_PLAYING_TOKEN"
	endpoint   = "https://ny27.ozliginus.com/api/internal/now-playing"

	sampleEvery  = 2500 * time.Millisecond
	minSendGap   = 5 * time.Second
	keepAlive    = 10 * time.Second
	requestLimit = 3 * time.Second

	maxCoverBytes    = 32 << 10 // protocol limit; the separate HTTP budget is stricter
	targetCoverBytes = 5 << 10
	maxCoverSide     = 160
	maxWireBytes     = 15 << 10 // keep a margin under the 16 KiB reverse-proxy cap
)

// ObservedDeck is internal live device data, never directly serialized.
type ObservedDeck struct {
	Deck                      int
	Generation, Title, Artist string
	DurationSeconds           int
	BPM, PitchPercent         *float64
	Key                       string
	CoverJPEG                 []byte
	CoverKind                 string
	Until                     time.Time
}

type Sample struct {
	Decks []ObservedDeck
	// Bound checks that the same paired device session still owns both reads.
	Bound func() bool
}

type Source func(context.Context) Sample

type wireDeck struct {
	Deck            int      `json:"deck"`
	TrackID         string   `json:"trackId"`
	Title           string   `json:"title"`
	Artist          string   `json:"artist"`
	DurationSeconds int      `json:"durationSeconds,omitempty"`
	CoverJPEG       []byte   `json:"coverJpeg,omitempty"`
	CoverKind       string   `json:"coverKind,omitempty"`
	BPM             *float64 `json:"bpm,omitempty"`
	PitchPercent    *float64 `json:"pitchPercent,omitempty"`
	Key             string   `json:"key,omitempty"`
}

type wirePayload struct {
	Decks []wireDeck `json:"decks"`
}

type outcome struct {
	ok, permanent bool
	tempo, legacy bool
	retry         time.Duration
}

type Publisher struct {
	token   string
	client  *http.Client
	running atomic.Bool
}

func New(token string) (*Publisher, error) {
	if !validToken(token) {
		return nil, errors.New("NY27 Now Playing requires a valid dedicated publisher token")
	}
	t := &http.Transport{
		DialContext:            (&net.Dialer{Timeout: 1700 * time.Millisecond, KeepAlive: 20 * time.Second}).DialContext,
		ForceAttemptHTTP2:      true,
		TLSClientConfig:        &tls.Config{MinVersion: tls.VersionTLS12},
		TLSHandshakeTimeout:    2 * time.Second,
		ResponseHeaderTimeout:  2300 * time.Millisecond,
		IdleConnTimeout:        20 * time.Second,
		MaxResponseHeaderBytes: 8 << 10,
		MaxConnsPerHost:        1,
	}
	return &Publisher{token: token, client: newClient(t)}, nil
}

func newClient(transport http.RoundTripper) *http.Client {
	return &http.Client{
		Transport: transport,
		Timeout:   requestLimit,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
}

func validToken(s string) bool {
	if len(s) < 43 || len(s) > 128 {
		return false
	}
	return asciiIdentity(s)
}

func asciiIdentity(s string) bool {
	for i := 0; i < len(s); i++ {
		c := s[i]
		if !(c >= 'A' && c <= 'Z' || c >= 'a' && c <= 'z' || c >= '0' && c <= '9' || c == '_' || c == '-') {
			return false
		}
	}
	return true
}

func publicText(s string, maxRunes int) string {
	s = strings.TrimSpace(s)
	lower := strings.ToLower(s)
	drive := len(lower) > 2 && lower[0] >= 'a' && lower[0] <= 'z' && lower[1] == ':' && lower[2] == '/'
	if !utf8.ValidString(s) || strings.ContainsAny(s, "<>\\") || strings.Contains(s, "://") || drive ||
		strings.HasPrefix(s, "/") || strings.Contains(s, "../") || strings.HasPrefix(s, "~/") {
		return ""
	}
	for _, prefix := range []string{"file:", "data:", "blob:", "http:", "https:", "javascript:"} {
		if strings.HasPrefix(lower, prefix) {
			return ""
		}
	}
	if strings.Contains(s, "/") {
		for _, ext := range []string{".mp3", ".flac", ".wav", ".aif", ".aiff", ".aac", ".m4a", ".ogg", ".opus", ".mp4"} {
			if strings.HasSuffix(lower, ext) {
				return ""
			}
		}
	}
	left := maxRunes
	end := len(s)
	for i, r := range s {
		if unicode.IsControl(r) || r == 0x061c || r == 0x200e || r == 0x200f ||
			r >= 0x202a && r <= 0x202e || r >= 0x2066 && r <= 0x2069 {
			return ""
		}
		if left == 0 && end == len(s) {
			end = i
		}
		left--
	}
	return strings.TrimSpace(s[:end])
}

func (p *Publisher) project(sample Sample, now time.Time) wirePayload {
	out := wirePayload{Decks: make([]wireDeck, 0, 2)}
	if sample.Bound == nil || !sample.Bound() || len(sample.Decks) > 2 {
		return out
	}
	var seen [3]int
	for _, d := range sample.Decks {
		if d.Deck == 1 || d.Deck == 2 {
			seen[d.Deck]++
		}
	}
	for _, d := range sample.Decks {
		if d.Deck < 1 || d.Deck > 2 || seen[d.Deck] != 1 || !now.Before(d.Until) ||
			len(d.Generation) < 8 || len(d.Generation) > 64 || !asciiIdentity(d.Generation) {
			continue
		}
		title := publicText(d.Title, 160)
		if title == "" {
			continue
		}
		mac := hmac.New(sha256.New, []byte(p.token))
		_, _ = mac.Write([]byte("ozl.ny27.now-playing.track.v1\x00" + strconv.Itoa(d.Deck) + "\x00" + d.Generation))
		w := wireDeck{
			Deck: d.Deck, TrackID: hex.EncodeToString(mac.Sum(nil)),
			Title: title, Artist: publicText(d.Artist, 120),
		}
		if d.DurationSeconds >= 1 && d.DurationSeconds <= 86400 {
			w.DurationSeconds = d.DurationSeconds
		}
		w.BPM = publicNumber(d.BPM, 1, 1000)
		w.PitchPercent = publicNumber(d.PitchPercent, -100, 1000)
		w.Key = publicCamelotKey(d.Key)
		if (d.CoverKind == "real" || d.CoverKind == "generated") && validSmallJPEG(d.CoverJPEG) {
			w.CoverJPEG, w.CoverKind = d.CoverJPEG, d.CoverKind
		}
		out.Decks = append(out.Decks, w)
	}
	sort.Slice(out.Decks, func(i, j int) bool { return out.Decks[i].Deck < out.Decks[j].Deck })
	return out
}

func (p *Publisher) put(ctx context.Context, body []byte, now time.Time) outcome {
	return p.putWithTempo(ctx, body, now, false)
}

func (p *Publisher) putWithTempo(ctx context.Context, body []byte, now time.Time, extended bool) outcome {
	if len(body) == 0 || len(body) > maxWireBytes {
		return outcome{permanent: true}
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPut, endpoint, bytes.NewReader(body))
	if err != nil {
		return outcome{permanent: true}
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+p.token)
	req.Header.Set("User-Agent", "ozl-dmx-studio-ny27")
	res, err := p.client.Do(req)
	if err != nil {
		return outcome{}
	}
	defer res.Body.Close()
	switch {
	case res.StatusCode == http.StatusNoContent:
		return outcome{ok: true, tempo: acceptedTempo(res.Header)}
	case extended && res.StatusCode == http.StatusBadRequest && legacyTempoFields(res):
		// This exact legacy schema error means this snapshot did not replace
		// the public state. Fall back on our next regularly scheduled send.
		return outcome{legacy: true}
	case res.StatusCode == http.StatusTooManyRequests || res.StatusCode == http.StatusServiceUnavailable:
		return outcome{retry: retryDelay(res.Header.Get("Retry-After"), now)}
	case res.StatusCode == http.StatusRequestTimeout || res.StatusCode >= 500:
		return outcome{}
	default:
		// Never retry a rejected token/body/route or a redirect in a loop.
		return outcome{permanent: true}
	}
}

func retryDelay(v string, now time.Time) time.Duration {
	if n, err := strconv.Atoi(v); err == nil && n >= 0 {
		return time.Duration(min(n, 60)) * time.Second
	}
	if at, err := http.ParseTime(v); err == nil {
		return min(60*time.Second, max(0, at.Sub(now)))
	}
	return 0
}

type cadence struct {
	lastTry, lastOK, next time.Time
	body                  []byte
	mayHaveDecks          bool
	tempo                 bool
	backoff               time.Duration
}

func (c *cadence) ready(now time.Time) bool {
	return !now.Before(c.next) && (c.lastTry.IsZero() || now.Sub(c.lastTry) >= minSendGap)
}

func (c *cadence) needs(body []byte, hasDecks bool, now time.Time) bool {
	if !hasDecks {
		return c.mayHaveDecks
	}
	return c.lastOK.IsZero() || now.Sub(c.lastOK) >= keepAlive || !sameNowPlayingBody(c.body, body)
}

func (c *cadence) tried(hasDecks bool, now time.Time) {
	c.lastTry = now
	c.mayHaveDecks = c.mayHaveDecks || hasDecks
}

func (c *cadence) record(result outcome, body []byte, hasDecks bool, now time.Time) {
	if result.ok {
		c.body, c.lastOK, c.mayHaveDecks = body, now, hasDecks
		c.backoff, c.next, c.tempo = 0, time.Time{}, result.tempo
		return
	}
	if result.legacy {
		c.tempo = false
	}
	c.backoff = min(30*time.Second, max(minSendGap, c.backoff*2))
	c.next = now.Add(max(c.backoff, result.retry))
}

// Account for the two Base64 images and actual JSON escaping, not just raw
// JPEG sizes. The final sender independently refuses any oversize body.
func marshalBudget(w wirePayload) ([]byte, error) {
	body, err := json.Marshal(w)
	if err != nil || len(body) <= maxWireBytes {
		return body, err
	}
	w.Decks = append([]wireDeck(nil), w.Decks...)
	for _, budget := range []int{4 << 10, 3 << 10, 2 << 10} {
		for i := range w.Decks {
			d := &w.Decks[i]
			if len(d.CoverJPEG) <= budget {
				continue
			}
			d.CoverJPEG = fitEncodedCover(d.CoverJPEG, budget)
			if len(d.CoverJPEG) == 0 {
				d.CoverJPEG = fitEncodedCover(GeneratedCover(""), budget)
				d.CoverKind = "generated"
				if len(d.CoverJPEG) == 0 {
					d.CoverKind = ""
				}
			}
		}
		body, err = json.Marshal(w)
		if err != nil || len(body) <= maxWireBytes {
			return body, err
		}
	}
	for i := range w.Decks {
		w.Decks[i].CoverJPEG, w.Decks[i].CoverKind = nil, ""
	}
	body, err = json.Marshal(w)
	if len(body) > maxWireBytes {
		return nil, errors.New("NY27 update exceeds its wire budget")
	}
	return body, err
}

// step is driven by the local controller, never by a browser request.
func (p *Publisher) step(ctx context.Context, read Source, c *cadence) State {
	readContext := ctx
	if c.tempo {
		readContext = WithDeckTempo(ctx)
	}
	sample := read(readContext)
	now := time.Now()
	wire := p.project(sample, now)
	extended := false
	for i, deck := range wire.Decks {
		if !c.tempo {
			wire.Decks[i].BPM, wire.Decks[i].PitchPercent, wire.Decks[i].Key = nil, nil, ""
		} else if deck.BPM != nil || deck.PitchPercent != nil || deck.Key != "" {
			extended = true
		}
	}
	body, err := marshalBudget(wire)
	hasDecks := len(wire.Decks) != 0
	if ctx.Err() != nil || err != nil {
		return ""
	}
	if !c.needs(body, hasDecks, now) {
		if hasDecks {
			return Active
		}
		return Waiting
	}
	c.tried(hasDecks, now)
	result := p.putWithTempo(ctx, body, now, extended)
	c.record(result, body, hasDecks, now)
	if ctx.Err() != nil {
		return ""
	}
	if result.permanent {
		return Rejected
	}
	if !result.ok {
		return Unavailable
	}
	if hasDecks {
		return Active
	}
	return Waiting
}
