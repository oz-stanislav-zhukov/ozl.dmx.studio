package ny27nowplaying

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"path/filepath"
	"sort"
	"sync"
	"time"

	"ozl.dmx.studio/internal/playhistory"
)

const historyURL = "https://ny27.ozliginus.com/api/history"
const historySampleEvery = 800 * time.Millisecond
const historyProgressEvery = 12 * time.Second
const historySetBreak = 20 * time.Minute
const historyBufferLimit = 512
const historyRetention = 2 * time.Hour

type historyRecord struct {
	ID              string `json:"id"`
	SessionID       string `json:"sessionId"`
	Deck            int    `json:"deck"`
	Source          string `json:"source"`
	Title           string `json:"title,omitempty"`
	Artist          string `json:"artist,omitempty"`
	StartedAt       int64  `json:"startedAt"`
	EndedAt         int64  `json:"endedAt"`
	PlayedMS        int64  `json:"playedMs"`
	SessionPlayedMS int64  `json:"sessionPlayedMs"`
}
type historyPending struct {
	w       historyRecord
	closed  bool
	invalid bool
	next    time.Time
	acked   int64
	order   uint64
}
type historyCapture struct {
	mu              sync.Mutex
	tracker         *playhistory.Tracker
	session         string
	since, lastSpan time.Time
	entries         map[string]*historyPending
	seq             uint64
}

func newHistoryCapture() *historyCapture {
	return &historyCapture{tracker: playhistory.New(), session: playhistory.UUID(), since: time.Now(), entries: make(map[string]*historyPending)}
}

// pending is per explicit opt-in lifetime: no last-venue plays, private local
// library, legacy playlists, old files or data from a revoked opt-in are sent.
func (s *historyCapture) sample(f playhistory.Frame) {
	s.mu.Lock()
	defer s.mu.Unlock()
	// Discard the portion of sensor age predating opt-in; never scan history.
	inputs := make([]playhistory.Input, 0, len(f.Inputs))
	for _, v := range f.Inputs {
		if v.Kind == playhistory.DeckTrack {
			v.Title = publicText(v.Title, 160)
			v.Artist = publicText(v.Artist, 120)
			if v.Title == "" {
				continue
			}
		}
		if !v.ObservedAt.Before(s.since) {
			inputs = append(inputs, v)
		}
	}
	f.Inputs = inputs
	if !s.lastSpan.IsZero() && f.At.Sub(s.lastSpan) > historySetBreak {
		s.tracker = playhistory.New()
		s.session = playhistory.UUID()
		s.lastSpan = time.Time{}
	}
	r := s.tracker.Observe(f)
	for _, c := range r.Changes {
		v := c.Record
		title, artist := publicText(v.Title, 160), publicText(v.Artist, 120)
		if v.Source == "track" && title == "" {
			continue
		}
		if v.Source == "bluetooth" {
			title, artist = "", ""
		}
		if c.Span != nil {
			s.lastSpan = f.At
		}
		entry := s.entries[v.ID]
		if entry == nil {
			if len(s.entries) >= historyBufferLimit {
				continue
			}
			s.seq++
			entry = &historyPending{order: s.seq}
			s.entries[v.ID] = entry
		}
		entry.w = historyRecord{ID: v.ID, SessionID: s.session, Deck: v.Deck, Source: v.Source, Title: title, Artist: artist, StartedAt: v.StartedMS, EndedAt: v.LastPlayedMS, PlayedMS: v.PlayedMS, SessionPlayedMS: r.SetPlayedMS}
		entry.closed = v.Closed
		if v.Closed {
			if entry.invalid || entry.acked == v.PlayedMS {
				delete(s.entries, v.ID)
			} else {
				entry.next = time.Time{}
			}
		}
	}
	for k, e := range s.entries {
		if e.closed && f.At.Sub(time.UnixMilli(e.w.EndedAt)) > historyRetention {
			delete(s.entries, k)
		}
	}
}
func (s *historyCapture) due(now time.Time) (historyRecord, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	candidates := make([]*historyPending, 0, len(s.entries))
	for _, e := range s.entries {
		if !e.invalid && e.w.PlayedMS > e.acked && !now.Before(e.next) {
			candidates = append(candidates, e)
		}
	}
	sort.Slice(candidates, func(i, j int) bool {
		if candidates[i].closed != candidates[j].closed {
			return candidates[i].closed
		}
		return candidates[i].order < candidates[j].order
	})
	if len(candidates) == 0 {
		return historyRecord{}, false
	}
	return candidates[0].w, true
}
func (s *historyCapture) ack(w historyRecord, at time.Time) {
	s.mu.Lock()
	defer s.mu.Unlock()
	e := s.entries[w.ID]
	if e == nil {
		return
	}
	e.acked = max(e.acked, w.PlayedMS)
	if e.closed && e.acked >= e.w.PlayedMS {
		delete(s.entries, w.ID)
		return
	}
	e.next = at.Add(historyProgressEvery)
	if e.closed {
		e.next = time.Time{}
	}
}

// A malformed record must not stop other decks or subsequent plays. Authentication
// and contract failures, in contrast, stop both sampling and delivery.
func (s *historyCapture) invalid(id string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if e := s.entries[id]; e != nil {
		if e.closed {
			delete(s.entries, id)
		} else {
			e.invalid = true
		}
	}
}

type historyOutcome struct {
	ok, permanent, invalid bool
	retry                  time.Duration
}

func (p *Publisher) postHistory(ctx context.Context, w historyRecord) historyOutcome {
	body, err := json.Marshal(w)
	if err != nil || len(body) > 4096 {
		return historyOutcome{permanent: true}
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, historyURL, bytes.NewReader(body))
	if err != nil {
		return historyOutcome{permanent: true}
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+p.token)
	req.Header.Set("User-Agent", "ozl-dmx-studio-ny27")
	res, err := p.client.Do(req)
	if err != nil {
		return historyOutcome{}
	}
	defer res.Body.Close()
	switch {
	case res.StatusCode == 204:
		return historyOutcome{ok: true}
	case res.StatusCode == 400 || res.StatusCode == 409:
		return historyOutcome{invalid: true}
	case res.StatusCode == 429 || res.StatusCode == 503:
		return historyOutcome{retry: retryDelay(res.Header.Get("Retry-After"), time.Now())}
	case res.StatusCode >= 500 || res.StatusCode == 408:
		return historyOutcome{}
	default:
		return historyOutcome{permanent: true}
	}
}

type HistorySource func(context.Context) playhistory.Frame

// HistoryController has a separate persisted switch and its own task context.
// The previous Now Playing switch cannot start this controller, and the token
// stays within the native process. History never samples while disabled.
type HistoryController struct {
	mu         sync.Mutex
	path       string
	report     Report
	pub        *Publisher
	read       HistorySource
	parent     context.Context
	cancel     context.CancelFunc
	generation uint64
}

func NewHistoryController(profile string, p *Publisher, read HistorySource) *HistoryController {
	path := filepath.Join(profile, "ny27-public-history.json")
	enabled, err := readHistoryPreference(path, p)
	h := &HistoryController{path: path, pub: p, read: read, report: Report{Configured: p != nil && read != nil, Enabled: enabled}}
	h.report.State = h.initialState()
	if err != nil {
		h.report.Enabled = false
		h.report.State = SettingsError
	}
	return h
}
func (h *HistoryController) initialState() State {
	if !h.report.Configured {
		return NotConfigured
	}
	if !h.report.Enabled {
		return Disabled
	}
	return Waiting
}
func (h *HistoryController) Report() Report { h.mu.Lock(); defer h.mu.Unlock(); return h.report }
func (h *HistoryController) SetEnabled(value bool) (Report, bool) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if value && (!h.report.Configured || h.report.State == SettingsError) {
		return h.report, false
	}
	if value == h.report.Enabled && h.report.State != SettingsError {
		return h.report, true
	}
	if h.cancel != nil {
		h.cancel()
		h.cancel = nil
	}
	h.generation++
	h.report.Enabled = false
	if err := saveHistoryPreference(h.path, h.pub, value); err != nil {
		h.report.State = SettingsError
		return h.report, false
	}
	h.report.Enabled = value
	h.report.State = h.initialState()
	h.startLocked()
	return h.report, true
}
func (h *HistoryController) Run(ctx context.Context) {
	h.mu.Lock()
	if h.parent != nil {
		h.mu.Unlock()
		return
	}
	h.parent = ctx
	h.startLocked()
	h.mu.Unlock()
	<-ctx.Done()
	h.mu.Lock()
	if h.cancel != nil {
		h.cancel()
		h.cancel = nil
	}
	h.parent = nil
	h.generation++
	h.mu.Unlock()
}
func (h *HistoryController) startLocked() {
	if h.parent == nil || h.parent.Err() != nil || !h.report.Enabled || !h.report.Configured || h.report.State == SettingsError {
		return
	}
	ctx, cancel := context.WithCancel(h.parent)
	h.cancel = cancel
	c := newHistoryCapture()
	generation := h.generation
	liveWake := make(chan struct{}, 1)
	go h.pub.runHistoryLive(ctx, liveWake, c.liveProjection)
	go func() {
		timer := time.NewTicker(historySampleEvery)
		defer timer.Stop()
		for ctx.Err() == nil {
			f := h.read(ctx)
			if ctx.Err() != nil {
				return
			}
			c.sample(f)
			select {
			case liveWake <- struct{}{}:
			default: // Only newest observed state is useful.
			}
			select {
			case <-ctx.Done():
				return
			case <-timer.C:
			}
		}
	}()
	go func() {
		timer := time.NewTicker(time.Second)
		defer timer.Stop()
		var next time.Time
		backoff := time.Duration(0)
		for {
			select {
			case <-ctx.Done():
				return
			case now := <-timer.C:
				if now.Before(next) {
					continue
				}
				w, ok := c.due(now)
				if !ok {
					continue
				}
				out := h.pub.postHistory(ctx, w)
				if ctx.Err() != nil {
					return
				}
				h.mu.Lock()
				if h.generation != generation || !h.report.Enabled {
					h.mu.Unlock()
					return
				}
				switch {
				case out.ok:
					c.ack(w, now)
					select {
					case liveWake <- struct{}{}:
					default:
					}
					backoff = 0
					h.report.State = Active
				case out.invalid:
					c.invalid(w.ID)
					backoff = 0
				case out.permanent:
					h.report.State = Rejected
					cancel()
				default:
					h.report.State = Unavailable
					backoff = min(10*time.Second, max(time.Second, 2*backoff))
					next = now.Add(max(backoff, out.retry))
				}
				h.mu.Unlock()
			}
		}
	}()
}
