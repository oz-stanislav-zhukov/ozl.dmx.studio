package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"math"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"

	"ozl.deck-media/nativewave"
)

const freshFor = 2800 * time.Millisecond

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

type sample struct {
	Marks           []deckMark `json:"marks,omitempty"`
	Stems           *deckStems `json:"stems,omitempty"`
	Version         int        `json:"version"`
	Deck            int        `json:"deck"`
	State           string     `json:"state"`
	ObservedAt      int64      `json:"observedAt"`
	Title           string     `json:"title"`
	Artist          string     `json:"artist"`
	Key             string     `json:"key"`
	DeckColor       deckRGB    `json:"deckColor,omitempty"`
	Duration        float64    `json:"durationMs"`
	MediaRef        string     `json:"mediaRef"`
	LocalTrackURI   string     `json:"localTrackUri"`
	LocalNetworkID  string     `json:"localNetworkId,omitempty"`
	DeckUniversalID string     `json:"deckUniversalId,omitempty"`
	DeckLibraryURI  string     `json:"deckLibraryUri,omitempty"`
}

type deckMedia struct {
	Marks      []deckMark `json:"marks,omitempty"`
	Stems      *deckStems `json:"stems,omitempty"`
	StreamWave string     `json:"streamWave,omitempty"`
	Service    string     `json:"service,omitempty"`
	Deck       int        `json:"deck"`
	SourceID   string     `json:"sourceId"`
	Generation string     `json:"generation"`
	AgeMS      int64      `json:"ageMs"`
	Title      string     `json:"title,omitempty"`
	Artist     string     `json:"artist,omitempty"`
	Key        string     `json:"key,omitempty"`
	DeckColor  deckRGB    `json:"deckColor,omitempty"`
	Duration   float64    `json:"durationMs,omitempty"`
	Artwork    bool       `json:"artwork,omitempty"`
	Waveform   bool       `json:"waveform,omitempty"`
}

type row struct {
	deckMedia
	id                                                     [32]byte
	apple, hasRef                                          bool
	received, firstSeen                                    time.Time
	art                                                    []byte
	wave                                                   waveState
	eligible, queued, attempted                            bool
	networkMediaRef, networkOwnerMatches, localURIRecorded bool
	networkPathHasPercent, networkPathHasEscape            bool
	universalIDPresent, resolverReturned, resolverPinned   bool
}

type coverJob struct {
	deck       int
	generation string
	ref        string
}

type store struct {
	mu        sync.Mutex
	decks     [2]row
	samples   [2]int64
	jobs      chan coverJob
	readCover func(string) []byte
	mixer     mixerState
	waveJobs  chan waveJob
	readWave  nativeOverviewLoader
}

func newStore(coverLoader func(string) []byte) *store {
	return &store{jobs: make(chan coverJob, 2), readCover: coverLoader, waveJobs: make(chan waveJob, 2)}
}

func bounded(t string, limit int) string {
	if len(t) > limit || strings.ContainsFunc(t, unicode.IsControl) {
		return ""
	}
	return strings.TrimSpace(t)
}

var serviceRef = regexp.MustCompile("^streaming://([A-Za-z0-9 ._-]{1,32})/")

// Where the deck's track comes from: the streaming service named by Engine
// itself, or "library" for a file on a drive. Never guessed from a title.
func trackService(ref string) string {
	if m := serviceRef.FindStringSubmatch(strings.ReplaceAll(ref, "%20", " ")); m != nil {
		return strings.Map(func(r rune) rune {
			if r >= 'a' && r <= 'z' || r >= '0' && r <= '9' {
				return r
			}
			return -1
		}, strings.ToLower(m[1]))
	}
	if strings.HasPrefix(ref, "net://") || strings.HasPrefix(ref, "file:///") || strings.HasPrefix(ref, "/") {
		return "library"
	}
	return ""
}

func fresh(r *row, now time.Time) bool {
	return r.Generation != "" && now.Sub(r.received) >= 0 && now.Sub(r.received) < freshFor
}

func (s *store) ingest(v sample, now time.Time) (map[string]any, error) {
	if v.Version != 1 || v.Deck < 1 || v.Deck > len(s.decks) ||
		(v.State != "loaded" && v.State != "empty" && v.State != "loading") ||
		v.ObservedAt < now.Add(-5*time.Second).UnixMilli() || v.ObservedAt > now.Add(2*time.Second).UnixMilli() {
		return nil, errors.New("invalid deck snapshot")
	}
	slot := v.Deck - 1
	s.mu.Lock()
	defer s.mu.Unlock()
	if v.ObservedAt <= s.samples[slot] && v.ObservedAt > s.samples[slot]-10000 {
		return map[string]any{"version": 1}, nil
	}
	s.samples[slot] = v.ObservedAt
	r := &s.decks[slot]
	if v.State != "loaded" {
		*r = row{}
		return map[string]any{"version": 1}, nil
	}
	title, artist, key := bounded(v.Title, 768), bounded(v.Artist, 768), bounded(v.Key, 48)
	ref := bounded(v.MediaRef, 4096)
	local := bounded(v.LocalTrackURI, 4096)
	duration := v.Duration
	if math.IsNaN(duration) || math.IsInf(duration, 0) || duration <= 0 || duration > 86400000 {
		duration = 0
	}
	if title == "" && artist == "" && ref == "" {
		*r = row{}
		return map[string]any{"version": 1}, nil
	}

	// Retain no private path in the status, and never infer an art lookup by
	// track title. Privacy/stale/transition state invalidates old associations.
	id := ref
	if id == "" {
		id = title + "\x00" + artist
	}
	// Same Link spelling can survive a drive replacement. A different resolver
	// identity never inherits the generation or a previous waveform URL.
	if v.DeckUniversalID != "" || v.DeckLibraryURI != "" {
		id += "\x00" + v.DeckUniversalID + "\x00" + v.DeckLibraryURI
	}
	keyHash := sha256.Sum256([]byte(id))
	if !fresh(r, now) || r.id != keyHash {
		var gen [16]byte
		if _, err := rand.Read(gen[:]); err != nil {
			return nil, err
		}
		*r = row{firstSeen: now, id: keyHash, deckMedia: deckMedia{
			Generation: hex.EncodeToString(gen[:]), Deck: v.Deck, SourceID: "local:" + strconv.Itoa(v.Deck),
		}}
	}
	r.apple, r.hasRef = strings.HasPrefix(ref, "streaming://AppleMusic/"), ref != ""
	r.received, r.Service = now, trackService(ref)
	r.Title, r.Artist, r.Key, r.Duration = title, artist, key, duration
	r.Marks, r.Stems = nil, nil
	if len(v.Marks) <= 17 {
		r.Marks = v.Marks
	}
	if v.Stems != nil && len(v.Stems.Channels) <= 4 {
		r.Stems = v.Stems
	}
	r.DeckColor = v.DeckColor // a missing value clears the previous heartbeat immediately
	_, _, admissible := mountedTrack(local)
	r.eligible = local != "" && local == ref && admissible
	if !r.eligible {
		r.art, r.Artwork, r.queued = nil, false, false
	}
	// Let two separate samples establish a freshly loaded local identity.
	// The I/O is asynchronous and will never hold the presentation lock.
	if s.readCover != nil && r.eligible && !r.attempted && !r.queued && now.Sub(r.firstSeen) >= 500*time.Millisecond {
		select {
		case s.jobs <- coverJob{deck: v.Deck, generation: r.Generation, ref: local}:
			r.queued = true
		default:
		}
	}
	track := nativewave.LocalTrack{
		MediaRef: ref, TrackURI: local, DurationMS: duration,
		OwnNetworkID: bounded(v.LocalNetworkID, 80),
		UniversalID:  v.DeckUniversalID, LibraryURI: v.DeckLibraryURI,
	}
	r.universalIDPresent, r.resolverReturned, r.resolverPinned = nativewave.LibraryPinStatus(track)
	r.networkMediaRef = strings.HasPrefix(ref, "net://")
	r.networkOwnerMatches = nativewave.SameNetworkOwner(track)
	r.networkPathHasPercent, r.networkPathHasEscape = nativewave.NetworkPercentForm(ref)
	r.localURIRecorded = local != ""
	s.queueNativeOverview(r, track, now)
	return map[string]any{"version": 1, "generation": r.Generation}, nil
}

func (s *store) status(now time.Time) []deckMedia {
	out := make([]deckMedia, 0, len(s.decks))
	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range s.decks {
		r := &s.decks[i]
		if fresh(r, now) {
			v := r.deckMedia
			if v.Marks == nil {
				v.Marks = r.wave.saved
			}
			if r.apple && r.wave.track != nil {
				switch {
				case len(r.wave.detail) > 0:
					v.Waveform = true
					v.StreamWave = "ready"
				case r.wave.streamDone:
					v.StreamWave = "overview"
				default:
					v.Waveform = false
					v.StreamWave = "analyzing"
				}
			}
			v.Artwork = v.Artwork || len(r.wave.cover) > 0
			v.AgeMS = now.Sub(r.received).Milliseconds()
			out = append(out, v)
		}
	}
	return out
}

func (s *store) image(deck int, rev string, now time.Time) []byte {
	s.mu.Lock()
	defer s.mu.Unlock()
	if deck < 1 || deck > len(s.decks) {
		return nil
	}
	r := &s.decks[deck-1]
	if fresh(r, now) && rev == r.Generation {
		if len(r.wave.cover) > 0 {
			return r.wave.cover
		}
		if r.eligible {
			return r.art
		}
	}
	return nil
}

func (s *store) load(job coverJob, clock func() time.Time) {
	s.mu.Lock()
	r := &s.decks[job.deck-1]
	allowed := fresh(r, clock()) && r.Generation == job.generation && r.eligible && r.queued && !r.attempted
	if allowed {
		r.queued, r.attempted = false, true
	}
	s.mu.Unlock()
	if !allowed {
		return
	}

	art := s.readCover(job.ref)

	s.mu.Lock()
	defer s.mu.Unlock()
	if fresh(r, clock()) && job.generation == r.Generation && r.eligible && len(art) != 0 {
		r.art, r.Artwork = art, true
	}
}

func (s *store) coverWorker(ctx context.Context) {
	for ctx.Err() == nil {
		select {
		case <-ctx.Done():
			return
		case job := <-s.jobs:
			if ctx.Err() != nil {
				return
			}
			s.load(job, time.Now)
		}
	}
}

func (s *store) diagnostics(now time.Time) []map[string]any {
	out := make([]map[string]any, 0, len(s.decks))
	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range s.decks {
		r := &s.decks[i]
		if fresh(r, now) {
			details := map[string]any{"deck": r.Deck, "localArtworkEligible": r.eligible,
				"attempted": r.attempted, "artworkReady": r.Artwork || len(r.wave.cover) > 0, "mediaRefPresent": r.hasRef, "apple": r.apple, "ageMs": now.Sub(r.received).Milliseconds(),
				"localOverviewIdentity": r.wave.track != nil, "nativeOverviewAttempted": r.wave.attempts != 0,
				"nativeOverviewReady": r.Waveform, "nativeOverviewOutcome": r.wave.outcome,
				"nativeOverviewAttempts": r.wave.attempts,
				"networkMediaRef":        r.networkMediaRef, "networkOwnerMatches": r.networkOwnerMatches,
				"networkPathHasPercent": r.networkPathHasPercent, "networkPathHasEscape": r.networkPathHasEscape,
				"localURIRecorded":   r.localURIRecorded,
				"overviewDurationOK": r.Duration > 0 && r.Duration <= 21600000}
			details["sameDeckUniversalIdPresent"] = r.universalIDPresent
			details["r4ResolverReturned"] = r.resolverReturned
			details["r4ResolverPinValid"] = r.resolverPinned
			if r.wave.volume != nil {
				details["nativeVolumeProof"] = r.wave.volume
			}
			out = append(out, details)
		}
	}
	return out
}
