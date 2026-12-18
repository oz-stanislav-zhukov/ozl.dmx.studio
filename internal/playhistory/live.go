package playhistory

import "time"

// LiveObservation uses the public-history writer's existing recorded UUID but
// is never exposed to browser clients. A record becomes live only after the
// normal tracker confirmed another interval. A retained ID alone isn't live.
type LiveObservation struct {
	ID       string
	Deck     int
	PlayedMS int64
	At       time.Time
}

func (t *Tracker) Active(now time.Time) []LiveObservation {
	rows := make([]LiveObservation, 0, 2)
	for deck := 1; deck <= 2; deck++ {
		s := t.slots[deck]
		if s == nil || s.kind != DeckTrack || s.mode != Playing || s.cue || s.muted ||
			!s.resumeUntil.IsZero() || s.record.PlayedMS <= 0 ||
			s.record.LastPlayedMS != s.last.UnixMilli() || now.Before(s.last) || now.Sub(s.last) >= MaxGap {
			continue
		}
		rows = append(rows, LiveObservation{ID: s.record.ID, Deck: deck, PlayedMS: s.record.PlayedMS, At: s.last})
	}
	return rows
}
