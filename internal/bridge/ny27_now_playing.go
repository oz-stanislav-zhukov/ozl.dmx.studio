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
	"time"

	"ozl.dmx.studio/internal/ny27nowplaying"
)

type nowPlayingPeer struct {
	clockBase, clockHost string
	media                mediaLocation
}

type nowPlayingSource struct {
	clock  func() (string, string)
	media  *mediaRelay
	covers [2]nowPlayingCover

	tempoPeer    nowPlayingPeer
	tempoWitness [2]tempoWitness
}

// NewNowPlayingSource reads just the existing authenticated device clocks and
// optional display companion. It polls independently of a visible renderer and
// does not add a route, send a controller action or ever see a publisher token.
func NewNowPlayingSource(client *http.Client, clock func() (string, string), endpoint func() (string, string, uint64)) ny27nowplaying.Source {
	s := &nowPlayingSource{clock: clock, media: newMediaRelay(client, endpoint)}
	return s.read
}

func (s *nowPlayingSource) peer() (nowPlayingPeer, bool) {
	if s.clock == nil || s.media.endpoint == nil || s.media.client == nil {
		return nowPlayingPeer{}, false
	}
	base, host, revision := s.media.endpoint()
	clock, clockHost := s.clock()
	if revision == 0 || !mediaLoopback(base) || !mediaLoopback(clock) ||
		strings.ContainsAny(host+clockHost, "/\\") || !mediaLoopback("http://"+host) || !mediaLoopback("http://"+clockHost) {
		return nowPlayingPeer{}, false
	}
	return nowPlayingPeer{clock, clockHost, mediaLocation{base, host, revision}}, true
}

func (s *nowPlayingSource) read(parent context.Context) ny27nowplaying.Sample {
	ctx, stop := context.WithTimeout(parent, 3200*time.Millisecond)
	defer stop()
	at, ok := s.peer()
	if !ok {
		s.covers = [2]nowPlayingCover{}
		s.tempoWitness = [2]tempoWitness{}
		return ny27nowplaying.Sample{}
	}
	if s.tempoPeer != at {
		s.tempoPeer, s.tempoWitness = at, [2]tempoWitness{}
	}
	bound := func() bool {
		other, live := s.peer()
		return live && other == at
	}
	rows := s.readJoined(ctx, at)
	attemptedArt := false
	for _, row := range rows {
		if s.coverFor(ctx, at, row.track, true) {
			attemptedArt = true
		}
	}
	if attemptedArt {
		// Re-observe the clocks AND the loaded generations after any uncached
		// artwork request. A late image with valid old headers still belongs to
		// the old track, even when the names of the two tracks are identical.
		rows = s.readJoined(ctx, at)
	}
	withTempo := ny27nowplaying.WantsDeckTempo(ctx)
	if withTempo && ctx.Err() == nil && bound() {
		rows = s.confirmTempo(ctx, at, rows, bound)
	}
	if ctx.Err() != nil || !bound() {
		s.covers = [2]nowPlayingCover{}
		s.tempoWitness = [2]tempoWitness{}
		return ny27nowplaying.Sample{}
	}
	var witnessed [2]tempoWitness
	out := ny27nowplaying.Sample{Bound: bound}
	for _, row := range rows {
		s.coverFor(ctx, at, row.track, false)
		t := row.track
		cover := s.covers[t.Deck-1]
		dur := 0
		if t.DurationMS >= 1000 && t.DurationMS <= 86400000 {
			dur = int(math.Round(t.DurationMS / 1000))
		}
		var bpm, pitch *float64
		if withTempo && tempoMatches(row, s.tempoWitness[t.Deck-1], time.Now()) {
			bpm = row.clock.effective
			pitch = ratioPitch(row.clock.original, bpm)
		}
		witnessed[t.Deck-1] = tempoWitness{generation: t.Generation, sourceID: t.SourceID, seen: row.mediaSeen}
		out.Decks = append(out.Decks, ny27nowplaying.ObservedDeck{
			Deck: t.Deck, Generation: t.Generation, Title: t.Title, Artist: t.Artist,
			DurationSeconds: dur, CoverJPEG: cover.jpeg, CoverKind: cover.kind, Until: row.until,
			BPM: bpm, PitchPercent: pitch, Key: t.Key,
		})
	}
	s.tempoWitness = witnessed
	return out
}

type nowPlayingRow struct {
	track     mediaTrack
	until     time.Time
	clock     nowPlayingTiming
	mediaSeen observationWindow
}

func (s *nowPlayingSource) readJoined(ctx context.Context, at nowPlayingPeer) []nowPlayingRow {
	clocks := s.readClocks(ctx, at)
	if clocks[0].until.IsZero() && clocks[1].until.IsZero() {
		return nil
	}
	readStarted := time.Now()
	tracks, ok := s.media.readTracksContext(ctx, at.media)
	if !ok {
		return nil
	}
	readFinished := time.Now()
	out := make([]nowPlayingRow, 0, 2)
	for _, t := range tracks {
		if t.Deck < 1 || t.Deck > 2 || t.Title == "" || !liveMediaGeneration(t.Generation) {
			continue
		}
		clock := clocks[t.Deck-1]
		clockUntil := clock.until
		mediaUntil := readStarted.Add(mediaTTL - ageDuration(*t.AgeMS))
		until := mediaUntil
		if clockUntil.Before(until) {
			until = clockUntil
		}
		if time.Now().Before(until) {
			out = append(out, nowPlayingRow{
				track: t, until: until, clock: clock,
				mediaSeen: observeWithin(readStarted, readFinished, *t.AgeMS),
			})
		}
	}
	return out
}

func liveMediaGeneration(g string) bool {
	if len(g) != 32 {
		return false
	}
	for i := range g {
		if c := g[i]; !(c >= '0' && c <= '9' || c >= 'a' && c <= 'f') {
			return false
		}
	}
	return true
}

func ageDuration(ms float64) time.Duration {
	return time.Duration(ms * float64(time.Millisecond))
}

type nowPlayingClock struct {
	Deck       int      `json:"deck"`
	Source     string   `json:"source"`
	SourceID   string   `json:"sourceId"`
	Playing    *bool    `json:"playing"`
	Cue        bool     `json:"cue"`
	Muted      bool     `json:"muted"`
	Stale      *bool    `json:"stale"`
	At         int64    `json:"at"`
	ObservedMS *float64 `json:"observedAgeMs"`
}

func (s *nowPlayingSource) readClocks(parent context.Context, at nowPlayingPeer) [2]nowPlayingTiming {
	var result [2]nowPlayingTiming
	started := time.Now()
	ctx, stop := context.WithTimeout(parent, 650*time.Millisecond)
	defer stop()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, strings.TrimSuffix(at.clockBase, "/")+"/status", nil)
	if err != nil {
		return result
	}
	req.Host = at.clockHost
	req.Header.Set("Accept", "application/json")
	resp, err := s.media.client.Do(req)
	if err != nil {
		return result
	}
	defer resp.Body.Close()
	typ, _, mimeErr := mime.ParseMediaType(resp.Header.Get("Content-Type"))
	const statusLimit = 1 << 20
	if resp.StatusCode != http.StatusOK || mimeErr != nil || typ != "application/json" || resp.ContentLength > statusLimit {
		return result
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, statusLimit+1))
	var status struct {
		AgeMS *float64 `json:"decksAgeMs"`
		Error *string  `json:"deckError"`
		Decks []struct {
			nowPlayingClock
			Original  json.RawMessage `json:"bpm"`
			Effective json.RawMessage `json:"currentBpm"`
		} `json:"decks"`
	}
	if err != nil || len(data) > statusLimit || json.Unmarshal(data, &status) != nil || len(status.Decks) > 16 ||
		status.Error == nil || *status.Error != "" || status.AgeMS == nil || *status.AgeMS < 0 {
		return result
	}
	finished := time.Now()
	var seen [2]int
	for _, d := range status.Decks {
		if d.Deck < 1 || d.Deck > 2 || d.Source != "local" || d.SourceID != "local:"+strconv.Itoa(d.Deck) {
			continue
		}
		i := d.Deck - 1
		seen[i]++
		if d.Playing == nil || !*d.Playing || d.Cue || d.Muted || d.Stale == nil || *d.Stale ||
			d.At <= 0 || d.ObservedMS == nil || *d.ObservedMS < 0 {
			continue
		}
		age := *status.AgeMS + *d.ObservedMS
		if age < float64(mediaTTL.Milliseconds()) {
			// Use the controller's relative observation age and our request's
			// monotonic time. The Windows and Engine OS wall clocks can differ.
			result[i] = nowPlayingTiming{
				until:    started.Add(mediaTTL - ageDuration(age)),
				seen:     observeWithin(started, finished, age),
				original: exactClockBPM(d.Original), effective: exactClockBPM(d.Effective),
			}
		}
	}
	for i := range result {
		if seen[i] != 1 {
			result[i] = nowPlayingTiming{}
		}
	}
	return result
}
