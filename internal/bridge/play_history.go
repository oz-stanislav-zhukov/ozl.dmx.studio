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

	"ozl.dmx.studio/internal/playhistory"
)

// NewPlaybackHistorySource uses the same paired loopback binding as "Now
// playing", without downloading covers, audio bytes or a media library.
// A title left loaded, a paired Bluetooth speaker, cue, remote peer, mixer
// energy and loss of metadata are never converted to a playback event.
func NewPlaybackHistorySource(client *http.Client, clock func() (string, string), endpoint func() (string, string, uint64)) func(context.Context) playhistory.Frame {
	s := &nowPlayingSource{clock: clock, media: newMediaRelay(client, endpoint)}
	return func(ctx context.Context) playhistory.Frame {
		off := func() playhistory.Frame { return playhistory.Frame{At: time.Now()} }
		at, ok := s.peer()
		if !ok {
			return off()
		}
		ctx, cancel := context.WithTimeout(ctx, 1100*time.Millisecond)
		defer cancel()
		start := time.Now()
		clocks, good := s.historyClocks(ctx, at, start)
		if !good {
			return off()
		}
		mediaAt := time.Now()
		tracks, ok := s.media.readTracksContext(ctx, at.media)
		cur, still := s.peer()
		now := time.Now()
		if !ok || ctx.Err() != nil || !still || cur != at {
			return off()
		}
		result := playhistory.Frame{At: now, Epoch: at.media.revision}
		for _, t := range tracks {
			if t.Deck < 1 || t.Deck > 2 || t.SourceID != "local:"+strconv.Itoa(t.Deck) || !liveMediaGeneration(t.Generation) || t.AgeMS == nil || !now.Before(mediaAt.Add(mediaTTL-ageDuration(*t.AgeMS))) {
				continue
			}
			d := clocks[t.Deck-1]
			if d.Stamp <= 0 || !now.Before(d.ObservedAt.Add(mediaTTL)) {
				continue
			}
			d.Title = t.Title
			d.Artist = t.Artist
			d.Generation = t.Generation
			result.Inputs = append(result.Inputs, d)
		}
		return result
	}
}
func (s *nowPlayingSource) historyClocks(ctx context.Context, at nowPlayingPeer, start time.Time) (result [2]playhistory.Input, ok bool) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, strings.TrimSuffix(at.clockBase, "/")+"/status", nil)
	if err != nil {
		return result, false
	}
	req.Host = at.clockHost
	req.Header.Set("Accept", "application/json")
	res, err := s.media.client.Do(req)
	if err != nil {
		return result, false
	}
	defer res.Body.Close()
	typ, _, e := mime.ParseMediaType(res.Header.Get("Content-Type"))
	const maxSize = 1 << 20
	if res.StatusCode != 200 || e != nil || typ != "application/json" || res.ContentLength > maxSize {
		return result, false
	}
	data, err := io.ReadAll(io.LimitReader(res.Body, maxSize+1))
	var status struct {
		AgeMS *float64 `json:"decksAgeMs"`
		Error *string  `json:"deckError"`
		Decks []struct {
			nowPlayingClock
			CueOK      *bool    `json:"cue"`
			PositionMS *float64 `json:"positionMs"`
		} `json:"decks"`
	}
	if err != nil || len(data) > maxSize || json.Unmarshal(data, &status) != nil || len(status.Decks) > 16 || status.Error == nil || *status.Error != "" || status.AgeMS == nil || *status.AgeMS < 0 {
		return result, false
	}
	var seen [2]int
	for _, d := range status.Decks {
		if d.Deck < 1 || d.Deck > 2 || d.Source != "local" || d.SourceID != "local:"+strconv.Itoa(d.Deck) {
			continue
		}
		i := d.Deck - 1
		seen[i]++
		if d.Playing == nil || d.CueOK == nil || d.Stale == nil || *d.Stale || d.At <= 0 || d.ObservedMS == nil || *d.ObservedMS < 0 {
			continue
		}
		age := *status.AgeMS + *d.ObservedMS
		if age < 0 || age >= float64(mediaTTL.Milliseconds()) {
			continue
		}
		mode := playhistory.Paused
		if *d.Playing {
			mode = playhistory.Playing
		}
		// The r4 gateway At ticks even when QML stops ingesting. Subtract its relative source age to deduplicate actual observations.
		stamp := d.At - int64(math.Round(*d.ObservedMS))
		if stamp <= 0 {
			continue
		}
		v := playhistory.Input{Deck: d.Deck, Kind: playhistory.DeckTrack, Mode: mode, Stamp: stamp, ObservedAt: start.Add(-ageDuration(age)), Cue: *d.CueOK, Muted: d.Muted}
		if d.PositionMS != nil && *d.PositionMS >= 0 && *d.PositionMS <= 86_400_000 {
			pos := int64(math.Round(*d.PositionMS))
			v.PositionMS = &pos
		}
		result[i] = v
	}
	for i := range seen {
		if seen[i] != 1 {
			result[i] = playhistory.Input{}
		}
	}
	return result, true
}
