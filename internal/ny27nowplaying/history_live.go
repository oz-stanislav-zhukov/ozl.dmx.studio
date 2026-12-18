package ny27nowplaying

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"slices"
	"time"

	"ozl.dmx.studio/internal/playhistory"
)

const historyLiveURL = historyURL + "/live"
const historyLiveRequest = 1350 * time.Millisecond

type historyLiveProjection struct {
	session string
	rows    []playhistory.LiveObservation
}

func (s *historyCapture) liveProjection(at time.Time) historyLiveProjection {
	s.mu.Lock()
	defer s.mu.Unlock()
	rows := s.tracker.Active(at)
	// Public refs exist only after the durable publisher acknowledges the
	// record. Never advertise rejected/private or unpersisted entries.
	rows = slices.DeleteFunc(rows, func(row playhistory.LiveObservation) bool {
		e := s.entries[row.ID]
		return e == nil || e.invalid || e.closed || e.acked == 0 || e.w.SessionID != s.session
	})
	return historyLiveProjection{session: s.session, rows: rows}
}

type historyLiveRow struct {
	ID         string `json:"id"`
	Deck       int    `json:"deck"`
	PlayedMS   int64  `json:"playedMs"`
	ObservedAt int64  `json:"observedAt"`
	AgeMS      int64  `json:"ageMs"`
}
type historyLiveBody struct {
	Version   int              `json:"version"`
	RunID     string           `json:"runId"`
	SessionID string           `json:"sessionId"`
	Sequence  uint64           `json:"sequence"`
	Active    []historyLiveRow `json:"active"`
}

func liveBody(run string, seq uint64, p historyLiveProjection, now time.Time) historyLiveBody {
	body := historyLiveBody{Version: 1, RunID: run, SessionID: p.session, Sequence: seq, Active: make([]historyLiveRow, 0, 2)}
	for _, row := range p.rows {
		age := now.Sub(row.At)
		if age < 0 || age >= playhistory.MaxGap {
			continue
		}
		body.Active = append(body.Active, historyLiveRow{
			ID: row.ID, Deck: row.Deck, PlayedMS: row.PlayedMS,
			ObservedAt: row.At.UnixMilli(), AgeMS: age.Milliseconds(),
		})
	}
	return body
}

func (p *Publisher) postHistoryLive(ctx context.Context, body historyLiveBody) historyOutcome {
	raw, err := json.Marshal(body)
	if err != nil || len(raw) > 4096 {
		return historyOutcome{permanent: true}
	}
	ctx, cancel := context.WithTimeout(ctx, historyLiveRequest)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, historyLiveURL, bytes.NewReader(raw))
	if err != nil {
		return historyOutcome{permanent: true}
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+p.token)
	req.Header.Set("User-Agent", "ozl-dmx-studio-ny27")
	response, err := p.client.Do(req)
	if err != nil {
		return historyOutcome{}
	}
	defer response.Body.Close()
	switch response.StatusCode {
	case http.StatusNoContent:
		return historyOutcome{ok: true}
	case http.StatusConflict:
		return historyOutcome{retry: time.Second}
	case http.StatusTooManyRequests, http.StatusServiceUnavailable:
		return historyOutcome{retry: retryDelay(response.Header.Get("Retry-After"), time.Now())}
	case http.StatusRequestTimeout, http.StatusInternalServerError, http.StatusBadGateway, http.StatusGatewayTimeout:
		return historyOutcome{}
	default:
		// Missing endpoint / old server / invalid key never interfere
		// with the durable history sender. No request is redirected.
		return historyOutcome{permanent: true}
	}
}

// Driven by the existing ~800ms samples. Never opens another deck/media
// connection, downloads covers, or writes persisted playback.
func (p *Publisher) runHistoryLive(ctx context.Context, wake <-chan struct{}, read func(time.Time) historyLiveProjection) {
	run := playhistory.UUID()
	var seq uint64
	var last historyLiveProjection
	var lastSession string
	var possibleLive bool
	var next time.Time
	defer func() {
		if possibleLive {
			// Clear is the sole request allowed after cancellation. It
			// carries no track data and cannot revoke another writer.
			clear := historyLiveProjection{session: lastSession}
			p.postHistoryLive(context.Background(), liveBody(run, seq+1, clear, time.Now()))
		}
	}()
	for {
		select {
		case <-ctx.Done():
			return
		case <-wake:
			if ctx.Err() != nil {
				return
			}
		}
		now := time.Now()
		sample := read(now)
		if len(sample.rows) == 0 && !possibleLive || len(sample.rows) != 0 && now.Before(next) ||
			sample.session == last.session && slices.Equal(sample.rows, last.rows) && (len(sample.rows) != 0 || !possibleLive) {
			continue
		}
		body := liveBody(run, seq+1, sample, now)
		if len(body.Active) == 0 && !possibleLive {
			continue
		}
		seq++
		if len(body.Active) != 0 {
			// A timed-out request might have reached the server.
			possibleLive, lastSession = true, sample.session
		}
		result := p.postHistoryLive(ctx, body)
		if result.ok {
			possibleLive, last = len(body.Active) != 0, sample
			next = time.Time{}
		} else if result.permanent {
			// Definitive refusal or an old route. The receiver expires any
			// previous marker; don't repeatedly contact an unsupported path.
			possibleLive = false
			return
		} else {
			next = time.Now().Add(max(historySampleEvery, result.retry))
		}
	}
}
