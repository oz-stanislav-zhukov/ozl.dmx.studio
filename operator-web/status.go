package main

import (
	"encoding/json"
	"math"
	"net/http"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode"
)

const freshnessMS = 1500

var generationID = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)
var rgbToken = regexp.MustCompile(`^#[0-9A-Fa-f]{6}$`)

type wireStatus struct {
	Running       *bool      `json:"running"`
	DecksAgeMS    *float64   `json:"decksAgeMs"`
	DeckError     string     `json:"deckError"`
	Decks         []wireDeck `json:"decks"`
	PatchRevision string     `json:"patchRevision"`
	Config        *struct {
		Patch []fixtureID `json:"patch"`
	} `json:"config"`
	Media struct {
		Decks []wireMedia `json:"decks"`
	} `json:"deckMediaV1"`
	Manual       json.RawMessage `json:"fixtureManualV1"`
	Capabilities struct {
		FixtureManual int `json:"fixtureManual"`
	} `json:"capabilities"`
}

type wireDeck struct {
	Deck        int      `json:"deck"`
	Source      string   `json:"source"`
	SourceID    string   `json:"sourceId"`
	Playing     bool     `json:"playing"`
	Cue         bool     `json:"cue"`
	Master      bool     `json:"master"`
	Stale       bool     `json:"stale"`
	BPM         float64  `json:"bpm"`
	CurrentBPM  float64  `json:"currentBpm"`
	Pitch       float64  `json:"pitch"`
	Beat        *float64 `json:"beat"`
	PositionMS  *float64 `json:"positionMs"`
	ObservedAge float64  `json:"observedAgeMs"`
}

type wireMedia struct {
	Deck       int      `json:"deck"`
	SourceID   string   `json:"sourceId"`
	Generation string   `json:"generation"`
	AgeMS      *float64 `json:"ageMs"`
	Title      string   `json:"title"`
	Artist     string   `json:"artist"`
	Key        string   `json:"key"`
	DeckColor  string   `json:"deckColor"`
	DurationMS float64  `json:"durationMs"`
	Artwork    bool     `json:"artwork"`
	Waveform   bool     `json:"waveform"`
}

type trackView struct {
	Generation string  `json:"generation"`
	Title      string  `json:"title"`
	Artist     string  `json:"artist"`
	Key        string  `json:"key"`
	DeckColor  string  `json:"deckColor,omitempty"`
	DurationMS float64 `json:"durationMs,omitempty"`
	Artwork    bool    `json:"artwork"`
	Waveform   bool    `json:"waveform"`
}

type deckView struct {
	Deck       int        `json:"deck"`
	Playing    bool       `json:"playing"`
	Master     bool       `json:"master"`
	BPM        *float64   `json:"bpm"`
	Beat       *int       `json:"beat"`
	PositionMS *float64   `json:"positionMs"`
	Track      *trackView `json:"track,omitempty"`
}

type fixtureView struct {
	fixtureID
	Assigned bool `json:"assigned"`
}

type statusView struct {
	Connected bool        `json:"connected"`
	Running   bool        `json:"running"`
	Decks     []deckView  `json:"decks"`
	Fixture   fixtureView `json:"fixture"`
	Manual    manualView  `json:"manual"`
}

func cleanText(text string, max int) string {
	out := make([]rune, 0, max)
	for _, r := range strings.TrimSpace(text) {
		if len(out) >= max {
			break
		}
		if !unicode.IsControl(r) && !unicode.Is(unicode.Cf, r) {
			out = append(out, r)
		}
	}
	return strings.TrimSpace(string(out))
}

func interval(v float64, lo, hi float64) bool {
	return !math.IsNaN(v) && v >= lo && v <= hi
}

func deckRank(source string) int {
	switch source {
	case "local":
		return 3
	case "peer":
		return 2
	case "prolink":
		return 1
	default:
		return 0
	}
}

func (s *wireStatus) hasFixture(f fixtureID) bool {
	count := 0
	for _, known := range s.Config.Patch {
		if known.Universe == f.Universe && known.Address == f.Address {
			if known.Profile != f.Profile {
				return false
			}
			count++
		}
	}
	return count == 1
}

func (s *wireStatus) projectDecks(elapsed time.Duration) ([]deckView, map[string]mediaGrant) {
	out, assets := []deckView{}, make(map[string]mediaGrant)
	if s.DeckError != "" || s.DecksAgeMS == nil || !interval(*s.DecksAgeMS, 0, freshnessMS-1) ||
		len(s.Decks) > 32 || len(s.Media.Decks) > 16 {
		return out, assets
	}
	baseAge := *s.DecksAgeMS + float64(elapsed.Milliseconds())
	live := make(map[int]wireDeck)
	localCount := make(map[int]int)
	for _, d := range s.Decks {
		if d.Deck < 1 || d.Deck > 4 || d.Stale || deckRank(d.Source) == 0 || !interval(d.ObservedAge, 0, freshnessMS-1) ||
			baseAge+d.ObservedAge >= freshnessMS {
			continue
		}
		if d.Source == "local" {
			localCount[d.Deck]++
		}
		previous := live[d.Deck]
		if previous.Deck == 0 || deckRank(d.Source) > deckRank(previous.Source) {
			live[d.Deck] = d
		}
	}
	keys := make([]int, 0, len(live))
	for id := range live {
		keys = append(keys, id)
	}
	sort.Ints(keys)
	for _, id := range keys {
		d := live[id]
		view := deckView{Deck: d.Deck, Playing: d.Playing || d.Cue, Master: d.Master}
		bpm := d.CurrentBPM
		if bpm <= 0 && interval(d.Pitch, -90, 100) {
			bpm = d.BPM * (1 + d.Pitch/100)
		}
		if interval(bpm, 1, 500) {
			view.BPM = &bpm
		}
		if d.Beat != nil && interval(*d.Beat, -999999, 999999) {
			beat := int(math.Floor(math.Mod(math.Mod(*d.Beat, 4)+4, 4))) + 1
			view.Beat = &beat
		}
		if d.Source != "prolink" && d.PositionMS != nil && interval(*d.PositionMS, -21600000, 21600000) {
			view.PositionMS = d.PositionMS
		}
		var match *wireMedia
		// The Windows bridge advertises media only for a uniquely bound local
		// deck. Peer/ProLink clocks may remain visible, but cannot grant assets.
		if d.Source == "local" && d.SourceID == localDeckSource(id) && localCount[id] == 1 {
			for i := range s.Media.Decks {
				m := &s.Media.Decks[i]
				if m.Deck != id || m.SourceID != d.SourceID || !generationID.MatchString(m.Generation) ||
					m.AgeMS == nil || !interval(*m.AgeMS, 0, freshnessMS-1) || *m.AgeMS+float64(elapsed.Milliseconds()) >= freshnessMS {
					continue
				}
				if match != nil {
					match = nil
					break // Two fresh track bindings cannot authorize an asset.
				}
				match = m
			}
		}
		if match != nil {
			m := match
			v := &trackView{Generation: m.Generation, Title: cleanText(m.Title, 200), Artist: cleanText(m.Artist, 160),
				Key: cleanText(m.Key, 16), Artwork: m.Artwork, Waveform: m.Waveform}
			if interval(m.DurationMS, 1, 21600000) {
				v.DurationMS = m.DurationMS
			}
			if rgbToken.MatchString(m.DeckColor) {
				v.DeckColor = m.DeckColor
			}
			view.Track = v
			a := mediaGrant{source: m.SourceID, duration: v.DurationMS, age: math.Max(*m.AgeMS, *s.DecksAgeMS+d.ObservedAge)}
			if m.Artwork {
				assets[mediaKey(id, m.Generation, "artwork")] = a
			}
			if m.Waveform {
				assets[mediaKey(id, m.Generation, "waveform")] = a
			}
		}
		out = append(out, view)
	}
	return out, assets
}

func localDeckSource(id int) string { return "local:" + strconv.Itoa(id) }

func (g *gateway) status(w http.ResponseWriter, r *http.Request, sess *operatorSession) {
	start := g.now()
	g.mu.Lock()
	sess.statusIssued++
	issued := sess.statusIssued
	g.mu.Unlock()
	s, _ := g.bridge.status(r.Context())
	trustedForWrites := !g.candidateManual || s == nil || s.Capabilities.FixtureManual != 1 || g.bridge.confirmsVersion(r.Context(), g.cfg.StudioVersion)
	view := statusView{Connected: s != nil, Decks: []deckView{}, Fixture: fixtureView{fixtureID: g.cfg.Fixture}}
	var assets map[string]mediaGrant
	if s != nil {
		view.Running = *s.Running
		view.Fixture.Assigned = s.hasFixture(g.cfg.Fixture)
		view.Decks, assets = s.projectDecks(g.now().Sub(start))
	}
	g.mu.Lock()
	if g.active != sess || !g.now().Before(sess.expires) {
		g.mu.Unlock()
		problem(w, http.StatusUnauthorized, "session_required")
		return
	}
	if issued <= sess.statusApplied {
		g.mu.Unlock()
		problem(w, http.StatusConflict, "status_superseded")
		return
	}
	sess.statusApplied = issued
	now := g.now()
	for key, a := range assets {
		a.expires = start.Add(time.Duration(float64(time.Millisecond) * (freshnessMS - a.age)))
		a.epoch = issued
		if previous := sess.assets[key]; now.Before(previous.expires) && a.source == previous.source && a.duration == previous.duration {
			a.epoch = previous.epoch
		}
		assets[key] = a
	}
	sess.assets = assets
	if trustedForWrites {
		view.Manual = g.manualStatus(s, sess, now)
	} else {
		view.Manual = blankManual("bridge_mismatch")
	}
	g.mu.Unlock()
	replyJSON(w, http.StatusOK, view)
}
