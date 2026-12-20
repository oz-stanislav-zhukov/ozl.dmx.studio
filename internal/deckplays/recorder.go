// Package deckplays keeps what the decks really played for the Studio account.
// It holds rows in memory only; the desktop app reads them over its private
// pipe and delivers them. Nothing is sampled until the app asks for it.
package deckplays

import (
	"context"
	"slices"
	"sort"
	"sync"
	"time"

	"ozl.dmx.studio/internal/ny27nowplaying"
	"ozl.dmx.studio/internal/playhistory"
)

const (
	Counted     = 30 * time.Second // a shorter start is a cue, not a play
	setBreak    = 20 * time.Minute
	sampleEvery = 800 * time.Millisecond
	abandoned   = 2 * time.Minute // the app stopped asking
	maxRows     = 512
	pageRows    = 40
	liveHold    = 4 * time.Second // one lost sample is not a stop
)

type Source func(context.Context) playhistory.Frame

type Play struct {
	ID        string `json:"id"`
	Set       string `json:"set"`
	Title     string `json:"title"`
	Artist    string `json:"artist"`
	StartedAt int64  `json:"startedAt"`
	EndedAt   int64  `json:"endedAt"`
	PlayedMS  int64  `json:"playedMs"`
	SetMS     int64  `json:"setMs"`
	Offset    int    `json:"offset"` // minutes east of UTC, so a day is the DJ's day
	Closed    bool   `json:"closed"`
	seq       int64
}

// Track is what a deck plays right now, counted as a play or not.
type Track struct {
	Title  string `json:"title"`
	Artist string `json:"artist"`
}

type Recorder struct {
	mu       sync.Mutex
	tracker  *playhistory.Tracker // nil while nobody records
	set      string
	asked    time.Time
	lastSpan time.Time
	rows     map[string]*Play
	seq      int64
	live     []Track
	liveAt   time.Time
	// Changed is told when another track starts or one stops. It must not block.
	Changed func()
}

func New() *Recorder { return &Recorder{rows: map[string]*Play{}} }

// Read returns rows changed after the cursor and forgets delivered, finished ones.
func (r *Recorder) Read(on bool, after int64, now time.Time) ([]Play, int64) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if !on {
		r.tracker, r.rows = nil, map[string]*Play{}
		return []Play{}, r.seq
	}
	r.asked = now
	if r.tracker == nil {
		r.begin()
	}
	out := []Play{}
	for id, row := range r.rows {
		if row.seq > after {
			if row.PlayedMS >= Counted.Milliseconds() {
				out = append(out, *row)
			}
		} else if row.Closed {
			delete(r.rows, id)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].seq < out[j].seq })
	if len(out) > pageRows {
		out = out[:pageRows]
		return out, out[pageRows-1].seq
	}
	return out, r.seq
}

// Live tells what plays at this moment, without waiting for it to count.
func (r *Recorder) Live(on bool, now time.Time) []Track {
	r.mu.Lock()
	defer r.mu.Unlock()
	if !on {
		return []Track{}
	}
	r.asked = now
	if r.tracker == nil {
		r.begin()
	}
	if now.Sub(r.liveAt) > liveHold {
		return []Track{}
	}
	return append([]Track{}, r.live...)
}

func (r *Recorder) begin() {
	r.tracker, r.set, r.lastSpan = playhistory.New(), playhistory.UUID(), time.Time{}
}

func (r *Recorder) active(now time.Time) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.tracker != nil && now.Sub(r.asked) > abandoned {
		r.tracker = nil
	}
	return r.tracker != nil
}

func (r *Recorder) sample(f playhistory.Frame) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.tracker == nil {
		return
	}
	inputs := make([]playhistory.Input, 0, len(f.Inputs))
	for _, v := range f.Inputs {
		v.Title, v.Artist = ny27nowplaying.PublicText(v.Title, 160), ny27nowplaying.PublicText(v.Artist, 120)
		if v.Kind == playhistory.DeckTrack && v.Title != "" {
			inputs = append(inputs, v)
		}
	}
	f.Inputs = inputs
	if f.Epoch != 0 && len(inputs) > 0 {
		before := r.live
		r.live, r.liveAt = nil, f.At
		for _, v := range inputs {
			if v.Mode == playhistory.Playing && !v.Cue && !v.Muted {
				r.live = append(r.live, Track{v.Title, v.Artist})
			}
		}
		if r.Changed != nil && !slices.Equal(before, r.live) {
			r.Changed()
		}
	}
	if !r.lastSpan.IsZero() && f.At.Sub(r.lastSpan) > setBreak {
		r.begin()
	}
	result := r.tracker.Observe(f)
	_, east := f.At.Zone()
	for _, change := range result.Changes {
		v := change.Record
		if change.Span != nil {
			r.lastSpan = f.At
		}
		row := r.rows[v.ID]
		if row == nil {
			if len(r.rows) >= maxRows {
				continue
			}
			row = &Play{ID: v.ID, Set: r.set, Offset: east / 60}
			r.rows[v.ID] = row
		}
		r.seq++
		row.Title, row.Artist, row.StartedAt, row.EndedAt = v.Title, v.Artist, v.StartedMS, v.LastPlayedMS
		row.PlayedMS, row.SetMS, row.Closed, row.seq = v.PlayedMS, result.SetPlayedMS, v.Closed, r.seq
	}
}

func (r *Recorder) Run(ctx context.Context, read Source) {
	tick := time.NewTicker(sampleEvery)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
			if r.active(time.Now()) {
				if f := read(ctx); ctx.Err() == nil {
					r.sample(f)
				}
			}
		}
	}
}

// Share lets two readers use one set of requests to the console: the link may
// be a slow mobile one.
func Share(read Source) Source {
	var mu sync.Mutex
	var last playhistory.Frame
	var taken time.Time
	return func(ctx context.Context) playhistory.Frame {
		mu.Lock()
		defer mu.Unlock()
		if !taken.IsZero() && time.Since(taken) < sampleEvery*3/4 {
			return last
		}
		f := read(ctx)
		if ctx.Err() == nil {
			last, taken = f, time.Now()
		}
		return f
	}
}
