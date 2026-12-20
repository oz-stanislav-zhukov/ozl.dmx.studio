package main

import (
	"context"
	"encoding/json"
	"math"
	"time"

	"ozl.deck-media/nativewave"
)

type nativeOverviewLoader func(context.Context, nativewave.LocalTrack) (nativewave.MatchedOverview, error)

type waveState struct {
	saved          []deckMark
	detail         []byte
	streamDone     bool
	percent        float64
	asked          time.Time // Studio wants the detail of a library track
	streamAttempts int
	retryStream    time.Time
	track          *nativewave.LocalTrack
	body           []byte
	cover          []byte
	audio          nativewave.AudioFile
	pending        bool
	attempts       int
	nextTry        time.Time
	firstProven    time.Time
	outcome        nativewave.Outcome
	volume         *nativewave.VolumeDetails
}

type waveJob struct {
	deck       int
	generation string
	track      *nativewave.LocalTrack
}

type nativeOverviewV1 struct {
	Version       int     `json:"version"`
	Deck          int     `json:"deck"`
	SourceID      string  `json:"sourceId"`
	Generation    string  `json:"generation"`
	Kind          string  `json:"kind"`
	DurationMS    float64 `json:"durationMs"`
	CoverageMS    float64 `json:"coverageMs"`
	BinsPerSecond float64 `json:"binsPerSecond"`
	Encoding      string  `json:"encoding"`
	Bands         []byte  `json:"bands"`
}

func (s *store) queueNativeOverview(r *row, track nativewave.LocalTrack, now time.Time) {
	if s.readWave == nil || !nativewave.Eligible(track) {
		r.wave = waveState{outcome: nativewave.OutcomeIneligible}
		r.Waveform = false
		return
	}
	if r.wave.track == nil || *r.wave.track != track {
		r.wave = waveState{track: &track, firstProven: now, outcome: nativewave.OutcomeQueued}
		r.Waveform = false
	}
	if r.wave.pending || len(r.wave.body) != 0 || r.wave.attempts >= 3 ||
		now.Before(r.wave.nextTry) || now.Sub(r.wave.firstProven) < 500*time.Millisecond {
		return
	}
	select {
	case s.waveJobs <- waveJob{deck: r.Deck, generation: r.Generation, track: r.wave.track}:
		r.wave.pending = true
		r.wave.outcome = nativewave.OutcomeQueued
	default:
		// Both decks share a bounded, independent read worker.
	}
}

func (s *store) loadNativeOverview(ctx context.Context, job waveJob, clock func() time.Time) {
	s.mu.Lock()
	r := &s.decks[job.deck-1]
	allowed := fresh(r, clock()) && r.Generation == job.generation && r.wave.track == job.track && r.wave.pending
	var identity deckMedia
	if allowed {
		identity = r.deckMedia
		r.wave.attempts++
		r.wave.outcome = nativewave.OutcomeReading
		r.wave.volume = nil
	}
	s.mu.Unlock()
	if !allowed {
		return
	}

	asset, err := s.readWave(ctx, *job.track)
	cover := thumbnail("image/jpeg", asset.CoverJPEG)
	count := len(asset.Bands) / 3
	duration, coverage, rate := asset.DurationMS(), asset.CoverageMS(), asset.BinsPerSecond()
	var body []byte
	if err == nil && asset.TrackID > 0 && count >= 2 && count <= 180000 && len(asset.Bands)%3 == 0 &&
		duration > 0 && duration <= 21600000 && coverage > 0 && coverage <= duration+100 &&
		rate > 0 && rate <= 160 && math.Abs(duration-job.track.DurationMS) <= 250 {
		body, _ = json.Marshal(nativeOverviewV1{
			Version: 1, Deck: identity.Deck, SourceID: identity.SourceID, Generation: identity.Generation,
			Kind: "native-overview", DurationMS: duration, CoverageMS: coverage, BinsPerSecond: rate,
			Encoding: "uint8", Bands: asset.Bands,
		})
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	if r.Generation != job.generation || r.wave.track != job.track {
		return // reloaded or unpublished while the DB was being read
	}
	r.wave.pending = false
	if fresh(r, clock()) && ctx.Err() == nil && len(cover) > 0 {
		r.wave.cover = cover
	}
	switch {
	case !fresh(r, clock()):
		r.wave.outcome = nativewave.OutcomeStale
	case ctx.Err() != nil:
		r.wave.outcome = nativewave.OutcomeDeadline
	case err != nil:
		r.wave.outcome = nativewave.OutcomeFor(err)
		r.wave.volume = nativewave.VolumeDetailsFor(err)
	case len(body) == 0:
		r.wave.outcome = nativewave.OutcomeAssetShape
	default:

		for _, m := range asset.Saved {
			kind := "cue"
			if m.End > 0 {
				kind = "saved"
			}
			r.wave.saved = append(r.wave.saved, deckMark{Kind: kind, Slot: m.Slot, MS: m.Start, EndMS: m.End, Color: deckRGB(m.Color)})
		}
		r.wave.body, r.wave.audio, r.Waveform = body, asset.Audio, true
		r.wave.outcome = nativewave.OutcomeReady
	}
	if !r.Waveform {
		// A newly analysed track may not be written yet. Retry at most two
		// times, detached from the presentation thread and from playback.
		r.wave.nextTry = clock().Add(time.Second * time.Duration(1<<r.wave.attempts))
	}
}

func (s *store) nativeOverviewWorker(ctx context.Context) {
	for ctx.Err() == nil {
		select {
		case <-ctx.Done():
			return
		case job := <-s.waveJobs:
			if ctx.Err() != nil {
				return
			}
			s.loadNativeOverview(ctx, job, time.Now)
		}
	}
}

func (s *store) nativeOverviewAsset(deck int, generation string, now time.Time) []byte {
	s.mu.Lock()
	defer s.mu.Unlock()
	if deck < 1 || deck > len(s.decks) {
		return nil
	}
	r := &s.decks[deck-1]
	if !fresh(r, now) || r.Generation != generation || (!r.Waveform && len(r.wave.detail) == 0) {
		return nil
	}
	if r.apple && len(r.wave.detail) > 0 {
		return r.wave.detail
	}
	return r.wave.body
}
