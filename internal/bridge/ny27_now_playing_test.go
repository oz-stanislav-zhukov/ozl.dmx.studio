package bridge

import (
	"bytes"
	"context"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"ozl.dmx.studio/internal/ny27nowplaying"
)

const (
	nowGenA = "0123456789abcdef0123456789abcd11"
	nowGenB = "0123456789abcdef0123456789abcd22"
	nowGenC = "0123456789abcdef0123456789abcd33"
)

func nowClockRow(deck int, playing bool, edits ...func(map[string]any)) map[string]any {
	row := map[string]any{
		"deck": deck, "source": "local", "sourceId": "local:" + strconv.Itoa(deck),
		"playing": playing, "cue": false, "stale": false, "at": time.Now().UnixMilli(), "sent": 0, "observedAgeMs": 25,
		"bpm": 142.92, "positionMs": 542, "master": true,
	}
	for _, edit := range edits {
		edit(row)
	}
	return row
}

func nowMediaRow(deck int, generation, title, artist string, artwork bool) map[string]any {
	return map[string]any{
		"deck": deck, "sourceId": "local:" + strconv.Itoa(deck), "generation": generation,
		"title": title, "artist": artist, "key": "5B", "durationMs": 245000 + deck*1000, "ageMs": 30,
		"artwork": artwork, "waveform": true, "path": "/private-source-folder/song.mp3",
	}
}

func writeNowStatus(w http.ResponseWriter, doc any) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(doc)
}

type nowFixture struct {
	read     ny27nowplaying.Source
	clockDoc atomic.Value
	mediaDoc atomic.Value
	revision atomic.Uint64
	online   atomic.Bool
}

func setupNowFixture(t *testing.T, art func(http.ResponseWriter, *http.Request, *nowFixture)) *nowFixture {
	t.Helper()
	f := new(nowFixture)
	f.online.Store(true)
	f.revision.Store(1)
	f.clockDoc.Store([]map[string]any{nowClockRow(1, true), nowClockRow(2, true)})
	f.mediaDoc.Store([]map[string]any{
		nowMediaRow(1, nowGenA, "First title", "Artist A", false),
		nowMediaRow(2, nowGenC, "Second title", "Artist B", false),
	})
	clock := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Host != "127.0.0.1:17834" || r.Method != "GET" || r.URL.Path != "/status" || r.URL.RawQuery != "" || r.Header.Get("Authorization") != "" {
			t.Error("unexpected controller call")
			http.NotFound(w, r)
			return
		}
		writeNowStatus(w, map[string]any{"running": false, "deckError": "", "decksAgeMs": 18, "decks": f.clockDoc.Load()})
	}))
	media := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Host != "127.0.0.1:17846" || r.Method != "GET" || r.URL.RawQuery != "" || r.Header.Get("Authorization") != "" {
			t.Error("unexpected companion call")
			http.NotFound(w, r)
			return
		}
		if r.URL.Path == "/status" {
			writeNowStatus(w, map[string]any{"deckMediaV1": map[string]any{"decks": f.mediaDoc.Load()}})
			return
		}
		if art == nil {
			t.Error("unexpected artwork fetch")
			http.NotFound(w, r)
			return
		}
		art(w, r, f)
	}))
	t.Cleanup(clock.Close)
	t.Cleanup(media.Close)
	f.read = NewNowPlayingSource(clock.Client(), func() (string, string) {
		if !f.online.Load() {
			return "", ""
		}
		return clock.URL, "127.0.0.1:17834"
	}, func() (string, string, uint64) {
		if !f.online.Load() {
			return "", "", f.revision.Load()
		}
		return media.URL, "127.0.0.1:17846", f.revision.Load()
	})
	return f
}

func TestNY27NowPlayingDecksStayIndependent(t *testing.T) {
	f := setupNowFixture(t, nil)
	only := func(first, second bool, ids ...int) {
		t.Helper()
		f.clockDoc.Store([]map[string]any{nowClockRow(1, first), nowClockRow(2, second)})
		x := f.read(context.Background())
		if x.Bound == nil || !x.Bound() || len(x.Decks) != len(ids) {
			t.Fatalf("want decks %v with live binding, got %v", ids, len(x.Decks))
		}
		for i, id := range ids {
			d := x.Decks[i]
			if d.Deck != id || d.DurationSeconds != 245+id || d.CoverKind != "generated" {
				t.Fatalf("detected wrong physical deck or media: %+v", d)
			}
			if id == 1 && (d.Title != "First title" || d.Artist != "Artist A" || d.Generation != nowGenA) ||
				id == 2 && (d.Title != "Second title" || d.Artist != "Artist B" || d.Generation != nowGenC) {
				t.Fatalf("bound to the wrong media record: %+v", d)
			}
		}
	}
	only(true, false, 1)
	only(false, true, 2)
	only(true, true, 1, 2)
	only(true, false, 1)
	only(false, true, 2)
	only(false, false)
}

func TestNY27NowPlayingRejectsPrivacyStaleClockAndWrongBinding(t *testing.T) {
	f := setupNowFixture(t, nil)
	for _, tc := range []struct {
		field string
		value any
	}{
		{"stale", true}, {"observedAgeMs", 1484}, {"observedAgeMs", nil}, {"at", 0},
		{"playing", nil}, {"muted", true}, {"cue", true}, {"source", "peer"}, {"sourceId", "local:2"},
	} {
		t.Run(tc.field+"_"+strconv.FormatBool(tc.value == nil), func(t *testing.T) {
			f.clockDoc.Store([]map[string]any{
				nowClockRow(1, true, func(m map[string]any) { m[tc.field] = tc.value }),
				nowClockRow(2, true),
			})
			x := f.read(context.Background())
			if len(x.Decks) != 1 || x.Decks[0].Deck != 2 {
				t.Fatalf("invalid row interferes with deck 2: %d decks", len(x.Decks))
			}
		})
	}
	f.clockDoc.Store([]map[string]any{nowClockRow(1, true), nowClockRow(2, true)})
	f.mediaDoc.Store([]map[string]any{nowMediaRow(2, nowGenC, "Only unmasked media", "Artist B", false)})
	x := f.read(context.Background())
	if len(x.Decks) != 1 || x.Decks[0].Deck != 2 {
		t.Fatal("masked or unadvertised metadata was leaked")
	}
	f.revision.Add(1)
	if x.Bound() {
		t.Fatal("a sample survived a session switch")
	}
	f.online.Store(false)
	if disconnected := f.read(context.Background()); len(disconnected.Decks) != 0 || disconnected.Bound != nil {
		t.Fatal("sample survived a disconnected controller")
	}
}

func solidNowCover(t *testing.T, pix color.RGBA) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 190, 188))
	for y := 0; y < 188; y++ {
		for x := 0; x < 190; x++ {
			img.SetRGBA(x, y, pix)
		}
	}
	var b bytes.Buffer
	if err := png.Encode(&b, img); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

func TestNY27NowPlayingLateOldCoverIsNeverReusedOnSameTitle(t *testing.T) {
	old := solidNowCover(t, color.RGBA{R: 250, A: 255})
	next := solidNowCover(t, color.RGBA{G: 250, A: 255})
	second := solidNowCover(t, color.RGBA{B: 250, A: 255})
	var oldCalls, newCalls, secondCalls atomic.Int32
	f := setupNowFixture(t, func(w http.ResponseWriter, r *http.Request, state *nowFixture) {
		parts := strings.Split(r.URL.Path, "/")
		if len(parts) != 5 || parts[1] != "engine-media" || parts[4] != "artwork" {
			t.Error("unexpected asset path")
			http.NotFound(w, r)
			return
		}
		var content []byte
		switch parts[3] {
		case nowGenA:
			oldCalls.Add(1)
			// Genuine old image, headers, and same visible title. The
			// companion changes loaded generation before this reply completes.
			state.mediaDoc.Store([]map[string]any{
				nowMediaRow(1, nowGenB, "Same title", "New artist", true),
				nowMediaRow(2, nowGenC, "Second title", "Artist B", true),
			})
			content = old
		case nowGenB:
			newCalls.Add(1)
			content = next
		case nowGenC:
			secondCalls.Add(1)
			content = second
		default:
			t.Error("unadvertised generation")
			http.NotFound(w, r)
			return
		}
		w.Header().Set(assetDeckHeader, parts[2])
		w.Header().Set(assetGenerationHeader, parts[3])
		w.Header().Set("Content-Type", "image/png")
		_, _ = w.Write(content)
	})
	f.mediaDoc.Store([]map[string]any{
		nowMediaRow(1, nowGenA, "Same title", "Old artist", true),
		nowMediaRow(2, nowGenC, "Second title", "Artist B", true),
	})
	x := f.read(context.Background())
	if len(x.Decks) != 2 || x.Decks[0].Generation != nowGenB || x.Decks[0].Artist != "New artist" ||
		x.Decks[0].CoverKind != "generated" || !bytes.Equal(x.Decks[0].CoverJPEG, ny27nowplaying.GeneratedCover("5B")) ||
		x.Decks[1].CoverKind != "real" || !bytes.Equal(x.Decks[1].CoverJPEG, ny27nowplaying.RealCover(second, "image/png")) {
		t.Fatal("late artwork surfaced under the wrong identity or changed the other deck")
	}
	y := f.read(context.Background())
	if len(y.Decks) != 2 || y.Decks[0].CoverKind != "real" || !bytes.Equal(y.Decks[0].CoverJPEG, ny27nowplaying.RealCover(next, "image/png")) ||
		oldCalls.Load() != 1 || newCalls.Load() != 1 || secondCalls.Load() != 1 {
		t.Fatal("new artwork was not fetched for its own generation, or copied from another deck")
	}
}
