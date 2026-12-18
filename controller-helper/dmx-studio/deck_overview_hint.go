package dmxstudio

import (
	"encoding/base64"
	"encoding/json"
	"io"
	"math"
	"net/http"
	"os"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Track-analysis hint (2026-12-19, owner: hard strobe in drops, smooth in
// soft parts). Engine's own saved overview of the loaded track, served
// locally by Deck Media, says how loud the music is around the playhead
// relative to the whole track. Read only; never changes Engine or Deck Media.
//
//	rank >= overviewLoud:  a loud section of this track (drop territory)
//	rank <  overviewSoft:  a soft section (breakdown, soft vocal)
const (
	overviewLoud   = .68
	overviewSoft   = .42
	overviewWindow = 4.0 // seconds of track averaged around the playhead
	overviewPoll   = 2 * time.Second
)

type overviewTrack struct {
	generation string
	binsPerSec float64
	rank       []float32 // per-bin percentile of smoothed low+mid energy
}

type overviewHints struct {
	mu     sync.Mutex
	tracks map[int]overviewTrack
}

func deckMediaURL() string {
	if u := strings.TrimSpace(os.Getenv("DECK_MEDIA_URL")); u != "" {
		return strings.TrimRight(u, "/")
	}
	return "http://127.0.0.1:17846"
}

func (f *Feature) overviewLoop() {
	client := &http.Client{Timeout: 3 * time.Second}
	ticker := time.NewTicker(overviewPoll)
	defer ticker.Stop()
	for {
		f.overview.refresh(client, deckMediaURL())
		select {
		case <-f.stop:
			return
		case <-ticker.C:
		}
	}
}

func deckMediaGet(client *http.Client, base, path string, limit int64) ([]byte, bool) {
	req, err := http.NewRequest(http.MethodGet, base+path, nil)
	if err != nil {
		return nil, false
	}
	req.Host = strings.TrimPrefix(strings.TrimPrefix(base, "http://"), "https://")
	resp, err := client.Do(req)
	if err != nil {
		return nil, false
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, false
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	return data, err == nil && int64(len(data)) <= limit
}

func (h *overviewHints) refresh(client *http.Client, base string) {
	data, ok := deckMediaGet(client, base, "/status", 1<<20)
	if !ok {
		return
	}
	var st struct {
		Media struct {
			Decks []struct {
				Deck       int    `json:"deck"`
				Generation string `json:"generation"`
				Waveform   bool   `json:"waveform"`
			} `json:"decks"`
		} `json:"deckMediaV1"`
	}
	if json.Unmarshal(data, &st) != nil {
		return
	}
	for _, d := range st.Media.Decks {
		if d.Deck < 1 || d.Deck > 4 || !d.Waveform || d.Generation == "" {
			continue
		}
		h.mu.Lock()
		known := h.tracks[d.Deck].generation == d.Generation
		h.mu.Unlock()
		if known {
			continue
		}
		body, ok := deckMediaGet(client, base, "/engine-media/"+strconv.Itoa(d.Deck)+"/"+d.Generation+"/waveform", 4<<20)
		if !ok {
			continue
		}
		var w struct {
			BinsPerSecond float64 `json:"binsPerSecond"`
			Bands         string  `json:"bands"`
		}
		if json.Unmarshal(body, &w) != nil {
			continue
		}
		raw, err := base64.StdEncoding.DecodeString(w.Bands)
		if err != nil {
			continue
		}
		if rank := overviewRanks(raw, w.BinsPerSecond); rank != nil {
			h.mu.Lock()
			if h.tracks == nil {
				h.tracks = map[int]overviewTrack{}
			}
			h.tracks[d.Deck] = overviewTrack{d.Generation, w.BinsPerSecond, rank}
			h.mu.Unlock()
		}
	}
}

// overviewRanks: packed low/mid/high bytes -> per-bin percentile (0..1) of
// the low+mid energy averaged over overviewWindow seconds.
func overviewRanks(bands []byte, binsPerSec float64) []float32 {
	n := len(bands) / 3
	if n < 8 || len(bands)%3 != 0 || !(binsPerSec > 0 && binsPerSec <= 160) {
		return nil
	}
	energy := make([]float64, n)
	for i := range energy {
		energy[i] = .6*float64(bands[i*3]) + .4*float64(bands[i*3+1])
	}
	half := max(1, int(overviewWindow*binsPerSec/2))
	smooth := make([]float64, n)
	sum, count := 0.0, 0
	for i := 0; i < n+half; i++ {
		if i < n {
			sum, count = sum+energy[i], count+1
		}
		if j := i - 2*half - 1; j >= 0 {
			sum, count = sum-energy[j], count-1
		}
		if k := i - half; k >= 0 && k < n {
			smooth[k] = sum / float64(count)
		}
	}
	sorted := append([]float64(nil), smooth...)
	sort.Float64s(sorted)
	rank := make([]float32, n)
	for i, v := range smooth {
		rank[i] = float32(sort.SearchFloat64s(sorted, v)) / float32(n-1)
	}
	return rank
}

// rankAt: the playhead's loudness rank on that deck's track, or -1.
func (h *overviewHints) rankAt(deck int, positionMS float64) float64 {
	h.mu.Lock()
	defer h.mu.Unlock()
	t, ok := h.tracks[deck]
	if !ok || math.IsNaN(positionMS) || positionMS < 0 {
		return -1
	}
	i := int(positionMS / 1000 * t.binsPerSec)
	if i >= len(t.rank) {
		return -1
	}
	return float64(t.rank[i])
}

// Called with f.mu held: loudness rank at the followed deck's playhead.
func (f *Feature) overviewRank(now time.Time) float64 {
	for _, d := range f.decks {
		if d.Deck != f.clock.deck || d.Stale || !d.Playing {
			continue
		}
		pos := d.PositionMS
		if !f.decksAt.IsZero() {
			pos += float64(now.Sub(f.decksAt).Milliseconds())
		}
		return f.overview.rankAt(d.Deck, pos)
	}
	return -1
}
