package bridge

import (
	"context"
	"encoding/json"
	"io"
	"math"
	"mime"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	mediaStatusBytes = 16 << 10
	mediaTTL         = 1500 * time.Millisecond
	// Track identity (title/artist/cover/color) is published by the console
	// about every 1.3 s, so its age routinely reaches ~1.45 s. A new track is a
	// new generation and replaces the card at once; only the hold is longer.
	mediaTrackTTL  = 10000 * time.Millisecond // mobile internet: RTT up to ~5 s
	mediaPollOK    = 350 * time.Millisecond
	mediaPollFail  = 3 * time.Second
	mediaPollRetry = 200 * time.Millisecond
	// One slow reply while a track downloads is not a lost companion.
	mediaReadTimeout = 2500 * time.Millisecond
)

// A revision is tied to the current SSH session and cannot survive a reconnect.
type mediaEndpoint func() (base, host string, revision uint64)

type mediaLocation struct {
	base, host string
	revision   uint64
}

type deckMark struct {
	Kind  string  `json:"kind"`
	Slot  int     `json:"slot"`
	MS    int     `json:"ms"`
	EndMS int     `json:"endMs,omitempty"`
	Color deckRGB `json:"color,omitempty"`
}
type stemChannel struct {
	On    *bool   `json:"on"`
	Color deckRGB `json:"color,omitempty"`
}
type deckStems struct {
	Available bool          `json:"available"`
	Channels  []stemChannel `json:"channels,omitempty"`
}

type mediaTrack struct {
	Marks      []deckMark `json:"marks,omitempty"`
	Stems      *deckStems `json:"stems,omitempty"`
	StreamWave string     `json:"streamWave,omitempty"`
	Service    string     `json:"service,omitempty"`
	Deck       int        `json:"deck"`
	SourceID   string     `json:"sourceId"`
	Generation string     `json:"generation"`
	AgeMS      *float64   `json:"ageMs"`
	Title      string     `json:"title,omitempty"`
	Artist     string     `json:"artist,omitempty"`
	Key        string     `json:"key,omitempty"`
	DeckColor  deckRGB    `json:"deckColor,omitempty"`
	DurationMS float64    `json:"durationMs,omitempty"`
	Artwork    bool       `json:"artwork,omitempty"`
	Waveform   bool       `json:"waveform,omitempty"`
}

type mediaSummary struct {
	Tracks []mediaTrack `json:"decks"`
}

type mediaRelay struct {
	client         *http.Client
	endpoint       mediaEndpoint
	mu             sync.Mutex
	at             mediaLocation
	pending        bool
	failures       uint8
	next, received time.Time
	cached         []mediaTrack
	mixer          *deckMixerFrame
	audioLink      func() (string, func(), error)
	readTime       time.Duration // last status read; paces the track download
}

func newMediaRelay(c *http.Client, endpoint mediaEndpoint) *mediaRelay {
	m := &mediaRelay{endpoint: endpoint}
	if c != nil {
		client := *c
		client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
		m.client = &client
	}
	return m
}

func (m *mediaRelay) current() (mediaLocation, []mediaTrack) {
	at, tracks, _ := m.currentStatus()
	return at, tracks
}

func (m *mediaRelay) location() mediaLocation {
	if m.endpoint == nil || m.client == nil {
		return mediaLocation{}
	}
	base, host, rev := m.endpoint()
	if base != "" && (host == "" || !mediaLoopback(base)) {
		base = ""
	}
	return mediaLocation{base, host, rev}
}

func (m *mediaRelay) currentStatus() (mediaLocation, []mediaTrack, *deckMixerFrame) {
	at := m.location()
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.at.revision > at.revision {
		return at, nil, nil
	}
	now := time.Now()
	if m.at != at {
		m.at, m.cached, m.mixer, m.pending, m.failures, m.next, m.received = at, nil, nil, false, 0, time.Time{}, time.Time{}
	}
	if at.base == "" {
		return at, nil, nil
	}
	if !m.pending && !now.Before(m.next) {
		m.pending = true
		go m.refresh(at)
	}
	current := make([]mediaTrack, 0, len(m.cached))
	for _, entry := range m.cached {
		age := *entry.AgeMS + float64(now.Sub(m.received).Milliseconds())
		if age < float64(mediaTrackTTL.Milliseconds()) {
			entry.AgeMS = &age
			current = append(current, entry)
		}
	}
	return at, current, agedDeckMixer(m.mixer, now.Sub(m.received))
}

func (m *mediaRelay) refresh(at mediaLocation) {
	started := time.Now()
	decks, mixer, ok := m.readMediaAndMixer(context.Background(), at)
	received := time.Now()
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.at != at {
		return
	}
	m.pending = false
	m.readTime = received.Sub(started)
	if !ok {
		// A late or failed read says nothing about the deck, so the last rows
		// stay and simply age out (mediaTrackTTL). Dropping them here blanked
		// title, cover and faders during every track download. A successful
		// read always replaces them; a new session revision clears them.
		wait := mediaPollFail
		if m.failures < 2 {
			m.failures++
			wait = mediaPollRetry
		}
		m.next = received.Add(wait)
		return
	}
	m.failures = 0
	for i := range decks {
		*decks[i].AgeMS += float64(received.Sub(started).Milliseconds())
	}
	m.cached, m.mixer, m.received, m.next = decks, agedDeckMixer(mixer, received.Sub(started)), received, received.Add(mediaPollOK)
}

func (m *mediaRelay) lastReadTime() time.Duration {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.readTime
}

func (m *mediaRelay) readTracks(at mediaLocation) ([]mediaTrack, bool) {
	return m.readTracksContext(context.Background(), at)
}

func (m *mediaRelay) readTracksContext(parent context.Context, at mediaLocation) ([]mediaTrack, bool) {
	tracks, _, ok := m.readMediaAndMixer(parent, at)
	return tracks, ok
}

func (m *mediaRelay) readMediaAndMixer(parent context.Context, at mediaLocation) ([]mediaTrack, *deckMixerFrame, bool) {
	ctx, stop := context.WithTimeout(parent, mediaReadTimeout)
	defer stop()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, strings.TrimSuffix(at.base, "/")+"/status", nil)
	if err != nil {
		return nil, nil, false
	}
	req.Host = at.host
	req.Header.Set("Accept", "application/json")
	res, err := m.client.Do(req)
	if err != nil {
		return nil, nil, false
	}
	defer res.Body.Close()
	typ, _, _ := mime.ParseMediaType(res.Header.Get("Content-Type"))
	if res.StatusCode != http.StatusOK || res.ContentLength > mediaStatusBytes || typ != "application/json" {
		return nil, nil, false
	}
	data, err := io.ReadAll(io.LimitReader(res.Body, mediaStatusBytes+1))
	if err != nil || len(data) > mediaStatusBytes {
		return nil, nil, false
	}
	var envelope struct {
		Media  *mediaSummary   `json:"deckMediaV1"`
		Mixer  json.RawMessage `json:"deckMixerV1"`
		Pads   json.RawMessage `json:"deckPadsV1"`
		Lights json.RawMessage `json:"deckLightsV1"`
	}
	if json.Unmarshal(data, &envelope) != nil || envelope.Media == nil || len(envelope.Media.Tracks) > 16 {
		return nil, nil, false
	}
	tracks := make([]mediaTrack, 0, 4)
	seen := [5]int{}
	for _, entry := range envelope.Media.Tracks {
		if entry.Deck < 1 || entry.Deck > 4 || entry.SourceID != "local:"+strconv.Itoa(entry.Deck) ||
			!validASCII(entry.Generation, 64, "_-") || entry.AgeMS == nil ||
			*entry.AgeMS < 0 || *entry.AgeMS >= float64(mediaTrackTTL.Milliseconds()) {
			continue
		}
		seen[entry.Deck]++
		entry.Title = limitedMediaText(entry.Title, 200)
		entry.Artist = limitedMediaText(entry.Artist, 160)
		entry.Key = limitedMediaText(entry.Key, 16)
		if entry.DurationMS < 0 || entry.DurationMS > 21600000 {
			entry.DurationMS = 0
		}
		if !validASCII(entry.Service, 32, "") {
			entry.Service = ""
		}
		if entry.StreamWave != "ready" && entry.StreamWave != "overview" {
			entry.StreamWave = ""
		}
		if len(entry.Marks) > 17 {
			entry.Marks = nil
		}
		if entry.Stems != nil && len(entry.Stems.Channels) > 4 {
			entry.Stems = nil
		}
		tracks = append(tracks, entry)
	}
	clear := tracks[:0]
	for _, entry := range tracks {
		if seen[entry.Deck] == 1 {
			clear = append(clear, entry)
		}
	}
	mix := decodeDeckMixer(envelope.Mixer)
	if mix != nil {
		// Shares the mixer timestamp. Older companions supply only the faders.
		mix.Lights = nil
		mix.Pads = nil
		var pads []*padBank
		if len(envelope.Pads) <= 4096 && json.Unmarshal(envelope.Pads, &pads) == nil && len(pads) == 2 {
			for i, bank := range pads {
				if bank != nil && (len(bank.Cells) != 4 || bank.Mode == "" || len(bank.Mode) > 32) {
					pads[i] = nil
				}
			}
			mix.Pads = pads
		}
		var lights deckLights
		if len(envelope.Lights) > 0 && len(envelope.Lights) <= 256 && json.Unmarshal(envelope.Lights, &lights) == nil {
			mix.Lights = &lights
		}
	}
	return clear, mix, true
}

func limitedMediaText(s string, max int) string {
	s = strings.Map(func(r rune) rune {
		if r <= 31 || r >= 127 && r <= 159 || r >= 0x202a && r <= 0x202e || r >= 0x2066 && r <= 0x2069 {
			return -1
		}
		return r
	}, strings.TrimSpace(s))
	for i := range s {
		if max == 0 {
			return s[:i]
		}
		max--
	}
	return s
}

func (m *mediaRelay) assetSource(r mediaRequest) (mediaLocation, mediaTrack, bool) {
	at, tracks := m.current()
	for _, t := range tracks {
		if t.Deck == r.deck && t.Generation == r.generation &&
			(r.asset == "artwork" && t.Artwork || (r.asset == "waveform" || r.asset == "console") && t.Waveform) {
			return at, t, true
		}
	}
	return at, mediaTrack{}, false
}

// Match companion identity to the existing authoritative DMX/Engine clock status.
// A metadata read cannot change clock, configuration, audio, actions, or output state.
func mergeEngineMedia(status []byte, tracks []mediaTrack) []byte {
	var helper struct {
		DecksAgeMS *float64 `json:"decksAgeMs"`
		DeckError  string   `json:"deckError"`
		Decks      []struct {
			Deck          int      `json:"deck"`
			SourceID      string   `json:"sourceId"`
			Stale         *bool    `json:"stale"`
			ObservedAgeMS *float64 `json:"observedAgeMs"`
		} `json:"decks"`
	}
	if len(tracks) == 0 || json.Unmarshal(status, &helper) != nil || helper.DecksAgeMS == nil ||
		helper.DeckError != "" || *helper.DecksAgeMS < 0 || *helper.DecksAgeMS >= float64(mediaTTL.Milliseconds()) {
		return status
	}
	actual := make([]mediaTrack, 0, len(tracks))
	for _, entry := range tracks {
		for _, d := range helper.Decks {
			observed := 0.0
			if d.ObservedAgeMS != nil {
				observed = *d.ObservedAgeMS
			}
			age := observed + *helper.DecksAgeMS
			if (d.Stale == nil || !*d.Stale) && d.Deck == entry.Deck && d.SourceID == entry.SourceID && observed >= 0 &&
				!math.IsNaN(age) && age < float64(mediaTTL.Milliseconds()) {
				if d.Stale == nil || d.ObservedAgeMS == nil {
					// Legacy metadata behavior is unchanged; color needs an explicit fresh clock.
					entry.DeckColor = ""
				}
				actual = append(actual, entry)
				break
			}
		}
	}
	if len(actual) == 0 {
		return status
	}
	var doc map[string]json.RawMessage
	if json.Unmarshal(status, &doc) != nil || doc == nil {
		return status
	}
	media, err := json.Marshal(mediaSummary{Tracks: actual})
	if err != nil {
		return status
	}
	doc["deckMediaV1"] = media
	data, err := json.Marshal(doc)
	if err != nil || len(data) > 1<<20 {
		return status
	}
	return data
}
