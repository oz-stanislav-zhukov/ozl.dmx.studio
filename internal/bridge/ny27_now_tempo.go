package bridge

import (
	"context"
	"encoding/json"
	"math"
	"time"
)

const (
	tempoWitnessHorizon   = 18 * time.Second
	tempoObservationSlack = 2 * time.Millisecond
	tempoResidentPulse    = 850 * time.Millisecond
	tempoReadReserve      = 170 * time.Millisecond
)

type observationWindow struct{ first, last time.Time }

type nowPlayingTiming struct {
	until               time.Time
	seen                observationWindow
	original, effective *float64
}

type tempoWitness struct {
	generation, sourceID string
	seen                 observationWindow
}

func observeWithin(start, end time.Time, age float64) observationWindow {
	if start.IsZero() || end.Before(start) || math.IsNaN(age) || age < 0 || age >= float64(mediaTTL.Milliseconds()) {
		return observationWindow{}
	}
	ago := ageDuration(age)
	return observationWindow{start.Add(-ago - tempoObservationSlack), end.Add(-ago + tempoObservationSlack)}
}

func validClockBPM(v float64) bool { return v >= 1 && v <= 1000 }

func exactClockBPM(raw json.RawMessage) *float64 {
	var value *float64
	if len(raw) == 0 || len(raw) > 40 || json.Unmarshal(raw, &value) != nil || value == nil || !validClockBPM(*value) {
		return nil
	}
	return value
}

func ratioPitch(original, effective *float64) *float64 {
	if original == nil || effective == nil || !validClockBPM(*original) || !validClockBPM(*effective) {
		return nil
	}
	// The local gateway does not report an independent fader pitch. Its
	// default Go zero isn't evidence. This is effective speed, including Sync.
	percent := (*effective / *original - 1) * 100
	if math.IsNaN(percent) || percent < -100 || percent > 1000 {
		return nil
	}
	return &percent
}

func tempoBefore(r nowPlayingRow, previous tempoWitness, now time.Time) bool {
	age := now.Sub(previous.seen.last)
	return r.clock.effective != nil && r.track.Generation == previous.generation && r.track.SourceID == previous.sourceID &&
		!previous.seen.last.IsZero() && !r.clock.seen.first.IsZero() && age >= 0 && age < tempoWitnessHorizon &&
		previous.seen.last.Before(r.clock.seen.first) && now.Before(r.clock.until)
}

func tempoMatches(r nowPlayingRow, previous tempoWitness, now time.Time) bool {
	return tempoBefore(r, previous, now) && !r.mediaSeen.first.IsZero() &&
		r.clock.seen.last.Before(r.mediaSeen.first) && now.Before(r.until)
}

// local:n anchors a physical deck, not a track. When the already paired
// clock sample is newer than the track companion, wait at most once for its
// normal resident observation, then check the same generation on both sides.
// This is just the authenticated companion GET already used for metadata, not
// a new poller. Without a proof we publish no numeric fields for that deck.
func (s *nowPlayingSource) confirmTempo(ctx context.Context, at nowPlayingPeer, rows []nowPlayingRow, bound func() bool) []nowPlayingRow {
	now := time.Now()
	deadline, _ := ctx.Deadline()
	delay := time.Duration(-1)
	for _, r := range rows {
		if !tempoBefore(r, s.tempoWitness[r.track.Deck-1], now) || tempoMatches(r, s.tempoWitness[r.track.Deck-1], now) {
			continue
		}
		wait := max(35*time.Millisecond, tempoResidentPulse+25*time.Millisecond-now.Sub(r.mediaSeen.last))
		if wait > tempoResidentPulse+30*time.Millisecond || !now.Add(wait+tempoReadReserve).Before(r.clock.until) ||
			!now.Add(wait+tempoReadReserve).Before(deadline) {
			continue
		}
		if delay < 0 || delay > wait {
			delay = wait
		}
	}
	if delay < 0 {
		return rows
	}
	timer := time.NewTimer(delay)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return rows
	case <-timer.C:
	}
	if !bound() {
		return rows
	}
	start := time.Now()
	tracks, ok := s.media.readTracksContext(ctx, at.media)
	end := time.Now()
	if !ok || !bound() {
		return rows
	}
	return recertifyTempoRows(rows, tracks, start, end)
}

// A successful follow-up can also disprove an old row: do not reinsert it
// when a deck is now unloaded, masked or on a different generation.
func recertifyTempoRows(rows []nowPlayingRow, tracks []mediaTrack, start, end time.Time) []nowPlayingRow {
	checked := make([]nowPlayingRow, 0, len(rows))
	for _, r := range rows {
		for _, t := range tracks {
			if r.track.Deck != t.Deck || r.track.SourceID != t.SourceID || r.track.Generation != t.Generation ||
				t.Title == "" || t.AgeMS == nil {
				continue
			}
			mediaUntil := start.Add(mediaTTL - ageDuration(*t.AgeMS))
			if mediaUntil.Before(r.clock.until) {
				r.until = mediaUntil
			} else {
				r.until = r.clock.until
			}
			if end.Before(r.until) {
				r.mediaSeen = observeWithin(start, end, *t.AgeMS)
				checked = append(checked, r)
			}
			break
		}
	}
	return checked
}
