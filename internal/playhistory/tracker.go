// Package playhistory records intervals of confirmed playback, not the nominal
// length of a file, media-playhead distance, or sound level. A positive result
// means playing on the named deck, not necessarily audible in the master mix.
package playhistory

import (
	"crypto/rand"
	"fmt"
	"slices"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

const (
	MaxGap           = 3 * time.Second
	ContinuityWindow = 12 * time.Second
	ResumeWindow     = 45 * time.Second
)

type Kind uint8

const (
	UnknownSource Kind = iota
	DeckTrack
	BluetoothInput // explicitly reported as routed input with active media transport
)

type Mode uint8

const (
	Unknown Mode = iota
	Playing
	Paused
	Stopped
)

// Input is a normalized, local-only observation. Epoch comes from a verified
// source binding. Stamp is an increasing source observation id, not host time.
// ObservedAt is a host time derived using a relative source age. Unknown,
// stale, duplicate and contradictory telemetry must not synthesize a play.
type Input struct {
	Deck          int // 1/2: physical decks; 0 allowed only for an explicit unassigned Bluetooth input
	Kind          Kind
	Mode          Mode
	Generation    string // per-load identity. Track: 32 lowercase hex; not exposed in stored rows.
	Title, Artist string // no song name is fabricated for Bluetooth
	ObservedAt    time.Time
	Stamp         int64
	PositionMS    *int64 // optional; only used to recognize a restart after a confirmed transport break
	Cue, Muted    bool
}
type Frame struct {
	At     time.Time
	Epoch  uint64  // 0 means this sample cannot confirm the current binding
	Inputs []Input // full snapshot; absent rows are not playing evidence
}
type Span struct {
	StartMS int64 `json:"startMs"`
	EndMS   int64 `json:"endMs"`
}
type Record struct {
	ID           string `json:"id"`
	Deck         int    `json:"deck"`
	Source       string `json:"source"`
	Title        string `json:"title,omitempty"`
	Artist       string `json:"artist,omitempty"`
	StartedMS    int64  `json:"startedMs"`
	LastPlayedMS int64  `json:"lastPlayedMs"`
	PlayedMS     int64  `json:"playedMs"`
	Closed       bool   `json:"closed"`
}
type Change struct {
	Record Record
	Span   *Span // only the newly observed interval, not entire row lifetime
}
type Result struct {
	Changes []Change
	// Sum of the union of all observed intervals in this session. Crossfading
	// two decks for 30 seconds adds 30 seconds here, but 30 to each entry.
	SetPlayedMS int64
}

type slot struct {
	record         Record
	kind           Kind
	generation     string
	stamp          int64
	last           time.Time
	resumeUntil    time.Time
	lastPos        int64
	mode           Mode
	cue, muted     bool
	transportBreak bool
}
type Tracker struct {
	newID   func() string
	epoch   uint64
	last    time.Time
	slots   [3]*slot
	recent  []Span
	totalMS int64
}

func New() *Tracker {
	return &Tracker{newID: func() string {
		return UUID()
	}}
}
func UUID() string {
	var b [16]byte
	rand.Read(b[:])
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}
func validGen(s string) bool {
	if len(s) != 32 {
		return false
	}
	for _, c := range s {
		if (c < '0' || c > '9') && (c < 'a' || c > 'f') {
			return false
		}
	}
	return true
}
func cleanText(s string, max int) (string, bool) {
	if !utf8.ValidString(s) || utf8.RuneCountInString(s) > max || strings.ContainsAny(s, "<>\\") || strings.Contains(s, "://") || strings.HasPrefix(strings.TrimSpace(s), "/") {
		return "", false
	}
	for _, c := range s {
		if unicode.IsControl(c) || c == 0x061c || c == 0x200e || c == 0x200f || (c >= 0x202a && c <= 0x202e) || (c >= 0x2066 && c <= 0x2069) {
			return "", false
		}
	}
	return strings.TrimSpace(s), true
}
func (v Input) valid(at time.Time) bool {
	if v.Mode < Playing || v.Mode > Stopped || v.Stamp <= 0 || v.ObservedAt.IsZero() || v.ObservedAt.After(at) || at.Sub(v.ObservedAt) > MaxGap {
		return false
	}
	switch v.Kind {
	case DeckTrack:
		title, ok := cleanText(v.Title, 160)
		_, artistOK := cleanText(v.Artist, 120)
		return (v.Deck == 1 || v.Deck == 2) && validGen(v.Generation) && ok && artistOK && title != ""
	case BluetoothInput:
		// A truly explicit Bluetooth source is logged without any title/artist,
		// device name, address, or fabricated media identity.
		return v.Deck >= 0 && v.Deck <= 2 && (v.Generation == "" || validGen(v.Generation))
	default:
		return false
	}
}
func (t *Tracker) finish(i int, r *Result) {
	if s := t.slots[i]; s != nil {
		if s.record.PlayedMS > 0 {
			s.record.Closed = true
			r.Changes = append(r.Changes, Change{Record: s.record})
		}
		t.slots[i] = nil
	}
}
func (t *Tracker) Close() Result {
	r := Result{SetPlayedMS: t.totalMS}
	for i := range t.slots {
		t.finish(i, &r)
	}
	t.epoch = 0
	return r
}
func (t *Tracker) begin(v Input) *slot {
	source := "track"
	title, artist := strings.TrimSpace(v.Title), strings.TrimSpace(v.Artist)
	if v.Kind == BluetoothInput {
		source = "bluetooth"
		title = ""
		artist = ""
	}
	pos := int64(-1)
	if v.PositionMS != nil && *v.PositionMS >= 0 {
		pos = *v.PositionMS
	}
	s := &slot{record: Record{ID: t.newID(), Deck: v.Deck, Source: source, Title: title, Artist: artist, StartedMS: v.ObservedAt.UnixMilli(), LastPlayedMS: v.ObservedAt.UnixMilli()}, kind: v.Kind, generation: v.Generation, stamp: v.Stamp, last: v.ObservedAt, lastPos: pos, mode: v.Mode}
	t.slots[v.Deck] = s
	return s
}

// A missing reading closes the *interval*, not immediately the play UUID.
// Never advance the deadline from duplicate, stale or missing observations.
func (s *slot) suspend(anchor time.Time, window time.Duration, transportBreak bool) {
	deadline := anchor.Add(window)
	if s.resumeUntil.IsZero() || deadline.Before(s.resumeUntil) {
		s.resumeUntil = deadline
	}
	s.transportBreak = s.transportBreak || transportBreak
}

func (t *Tracker) uncertain(i int, at time.Time, r *Result) {
	if s := t.slots[i]; s != nil {
		if !validGen(s.generation) {
			t.finish(i, r)
			return
		}
		s.suspend(s.last, ContinuityWindow, false)
		if at.After(s.resumeUntil) {
			t.finish(i, r)
		}
	}
}

func (t *Tracker) slotInput(i int, v *Input, at time.Time, r *Result) {
	if v == nil || !v.valid(at) {
		t.uncertain(i, at, r)
		return
	}
	s := t.slots[i]
	if s != nil && !s.resumeUntil.IsZero() && at.After(s.resumeUntil) {
		t.finish(i, r)
		s = nil
	}
	title, artist := strings.TrimSpace(v.Title), strings.TrimSpace(v.Artist)
	playing := v.Mode == Playing && !v.Cue && !v.Muted
	if s != nil {
		if v.Stamp == s.stamp {
			// An unchanged source sample can jitter the host-derived time.
			// A contradictory report cannot confirm the interval between plays.
			if at.Sub(s.last) > MaxGap || s.mode != v.Mode || s.cue != v.Cue || s.muted != v.Muted ||
				s.kind != v.Kind || s.generation != v.Generation ||
				(v.Kind == DeckTrack && (s.record.Title != title || s.record.Artist != "" && artist != "" && s.record.Artist != artist)) {
				t.uncertain(i, at, r)
			}
			return
		}
		if v.Stamp < s.stamp || v.ObservedAt.Before(s.last) {
			t.uncertain(i, at, r)
			return
		}
		if s.kind != v.Kind || s.generation != v.Generation {
			// A fresh, ordered load/source change is an actual boundary.
			// Do not join same-title tracks or charge either the gap.
			t.finish(i, r)
			s = nil
		} else if v.Kind == DeckTrack && (s.record.Title != title || s.record.Artist != "" && artist != "" && s.record.Artist != artist) {
			// The server identity is immutable. Do not attribute an
			// inconsistent track/artist observation to the previous title.
			t.uncertain(i, at, r)
			return
		}
	}
	if s == nil {
		if playing {
			t.begin(*v)
		}
		return
	}
	if v.ObservedAt.Sub(s.last) > MaxGap {
		s.suspend(s.last, ContinuityWindow, false)
		if !validGen(s.generation) || at.After(s.resumeUntil) {
			t.finish(i, r)
			if playing {
				t.begin(*v)
			}
			return
		}
	}

	if !playing {
		if !validGen(s.generation) && (v.Mode == Stopped || v.Cue || v.Muted) {
			t.finish(i, r)
			return
		}
		window := ContinuityWindow
		transportBreak := !v.Cue && !v.Muted && (v.Mode == Paused || v.Mode == Stopped)
		if transportBreak && v.Mode == Paused {
			window = ResumeWindow
		}
		s.suspend(v.ObservedAt, window, transportBreak)
		s.last, s.stamp, s.mode, s.cue, s.muted = v.ObservedAt, v.Stamp, v.Mode, v.Cue, v.Muted
		return
	}

	// Transport stop/pause plus a clear return to the beginning is a new
	// play even with the same Engine load ID. A hot-cue/seek while playing
	// or telemetry loss only is not evidence of a deliberate restart.
	restarted := s.transportBreak && v.Kind == DeckTrack && v.PositionMS != nil &&
		*v.PositionMS >= 0 && *v.PositionMS <= 1500 && s.lastPos >= 10000
	if restarted {
		t.finish(i, r)
		t.begin(*v)
		return
	}
	if v.Kind == DeckTrack && s.record.Artist == "" {
		s.record.Artist = artist
	}
	if s.resumeUntil.IsZero() {
		span := Span{StartMS: s.last.UnixMilli(), EndMS: v.ObservedAt.UnixMilli()}
		if span.EndMS > span.StartMS {
			s.record.PlayedMS += span.EndMS - span.StartMS
			s.record.LastPlayedMS = span.EndMS
			r.Changes = append(r.Changes, Change{Record: s.record, Span: &span})
			t.addCoverage(span)
		}
	} else {
		// Re-anchor instead of charging any of the suspended time.
		s.resumeUntil, s.transportBreak = time.Time{}, false
	}
	s.last, s.stamp, s.mode, s.cue, s.muted = v.ObservedAt, v.Stamp, v.Mode, v.Cue, v.Muted
	if v.PositionMS != nil && *v.PositionMS >= 0 {
		s.lastPos = *v.PositionMS
	}
}

// addCoverage updates the interval union across simultaneous decks. Only the
// short input-reorder horizon is retained; lifetime memory is bounded.
func (t *Tracker) addCoverage(in Span) {
	fresh := in.EndMS - in.StartMS
	for _, s := range t.recent {
		fresh -= max(int64(0), min(s.EndMS, in.EndMS)-max(s.StartMS, in.StartMS))
	}
	t.totalMS += fresh
	t.recent = append(t.recent, in)
	slices.SortFunc(t.recent, func(a, b Span) int {
		if a.StartMS < b.StartMS {
			return -1
		}
		if a.StartMS > b.StartMS {
			return 1
		}
		return 0
	})
	out := t.recent[:0]
	for _, s := range t.recent {
		if len(out) > 0 && out[len(out)-1].EndMS >= s.StartMS {
			out[len(out)-1].EndMS = max(out[len(out)-1].EndMS, s.EndMS)
		} else {
			out = append(out, s)
		}
	}
	t.recent = out
}

// Observe must be called serially with a full sample; do not feed now-playing
// TTL rows, cached names from the NY27 site or mere device-paired state.
func (t *Tracker) Observe(f Frame) Result {
	r := Result{SetPlayedMS: t.totalMS}
	if f.At.IsZero() {
		return r
	}
	if !t.last.IsZero() {
		if !f.At.After(t.last) {
			return r
		}
		// UTC jumps relative to monotonic time cannot be trusted as duration.
		if abs64((f.At.UnixMilli()-t.last.UnixMilli())-f.At.Sub(t.last).Milliseconds()) > 1000 {
			for i := range t.slots {
				t.finish(i, &r)
			}
			t.recent = nil
		}
	}
	t.last = f.At
	if f.Epoch != 0 && t.epoch != f.Epoch {
		for i := range t.slots {
			t.finish(i, &r)
		}
		t.epoch = f.Epoch
	}
	t.recent = slices.DeleteFunc(t.recent, func(s Span) bool { return s.EndMS < f.At.Add(-2*MaxGap).UnixMilli() })
	if f.Epoch == 0 {
		for i := range t.slots {
			t.uncertain(i, f.At, &r)
		}
		return r
	}
	var count [3]int
	var inputs [3]*Input
	for i := range f.Inputs {
		v := &f.Inputs[i]
		if v.Deck < 0 || v.Deck > 2 {
			continue
		}
		count[v.Deck]++
		inputs[v.Deck] = v
	}
	for i := range t.slots {
		if count[i] != 1 {
			inputs[i] = nil
		}
		t.slotInput(i, inputs[i], f.At, &r)
	}
	r.SetPlayedMS = t.totalMS
	return r
}
func abs64(n int64) int64 {
	if n < 0 {
		return -n
	}
	return n
}
