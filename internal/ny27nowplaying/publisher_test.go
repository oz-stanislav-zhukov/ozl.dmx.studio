package ny27nowplaying

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"regexp"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

var demoToken = strings.Repeat("a", 64)

type fixtureTransport func(*http.Request) (*http.Response, error)

func (f fixtureTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func fixturePublisher(t *testing.T, handler http.HandlerFunc) *Publisher {
	t.Helper()
	site := httptest.NewTLSServer(handler)
	t.Cleanup(site.Close)
	dummy, err := url.Parse(site.URL)
	if err != nil {
		t.Fatal(err)
	}
	base := site.Client().Transport
	client := newClient(fixtureTransport(func(r *http.Request) (*http.Response, error) {
		if r.URL.String() != endpoint {
			t.Error("request escaped the one publisher destination")
			return nil, http.ErrUseLastResponse
		}
		c := r.Clone(r.Context())
		u := *r.URL
		u.Scheme, u.Host = dummy.Scheme, dummy.Host
		c.URL, c.Host = &u, dummy.Host
		return base.RoundTrip(c)
	}))
	return &Publisher{token: demoToken, client: client}
}

func TestPublisherFixedTLSWireAndClear(t *testing.T) {
	var received atomic.Int32
	p := fixturePublisher(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "PUT" || r.URL.Path != "/api/internal/now-playing" || r.URL.Scheme != "" || r.URL.RawQuery != "" ||
			r.Header.Get("Authorization") != "Bearer "+demoToken || r.Header.Get("Content-Type") != "application/json" ||
			r.Header.Get("Cookie") != "" || r.Header.Get("Origin") != "" || r.Header.Get("Sec-Fetch-Site") != "" ||
			r.TLS == nil {
			t.Error("unexpected TLS wire method or authentication")
		}
		body, err := io.ReadAll(io.LimitReader(r.Body, 96<<10))
		var doc map[string][]map[string]json.RawMessage
		if err != nil || json.Unmarshal(body, &doc) != nil || len(doc) != 1 || doc["decks"] == nil {
			t.Error("invalid publisher JSON envelope")
		}
		if received.Add(1) == 1 {
			decks := doc["decks"]
			if len(decks) != 2 {
				t.Errorf("expected 2 live decks, got %d", len(decks))
				w.WriteHeader(400)
				return
			}
			if len(decks[0]) != 7 || len(decks[1]) != 4 {
				t.Error("unexpected per-deck fields")
			}
			for key := range decks[0] {
				switch key {
				case "deck", "title", "artist", "trackId", "durationSeconds", "coverJpeg", "coverKind":
				default:
					t.Error("disclosed an unlisted field")
				}
			}
			var b64 string
			_ = json.Unmarshal(decks[0]["coverJpeg"], &b64)
			raw, err := base64.StdEncoding.DecodeString(b64)
			if err != nil || !validSmallJPEG(raw) || base64.StdEncoding.EncodeToString(raw) != b64 ||
				string(decks[0]["deck"]) != "1" || string(decks[1]["deck"]) != "2" {
				t.Error("bad IDs, JPEG bound or standard base64")
			}
		} else if string(body) != `{"decks":[]}` {
			t.Error("clear must be a JSON empty list")
		}
		w.WriteHeader(http.StatusNoContent)
	})
	defer p.client.CloseIdleConnections()
	now := time.Now()
	rows := Sample{Bound: func() bool { return true }, Decks: []ObservedDeck{
		{Deck: 2, Generation: "fixture_generation_two", Title: "Second", Artist: "AC/DC", Until: now.Add(time.Second)},
		{Deck: 1, Generation: "fixture_generation_one", Title: "First", Artist: "Artist", Until: now.Add(time.Second), DurationSeconds: 260,
			CoverKind: "generated", CoverJPEG: GeneratedCover("1A")},
	}}
	wire := p.project(rows, now)
	for _, sample := range []wirePayload{wire, p.project(Sample{}, now)} {
		body, err := json.Marshal(sample)
		if err != nil || !p.put(context.Background(), body, now).ok {
			t.Fatal("local fixture did not accept publisher wire")
		}
	}
	if received.Load() != 2 {
		t.Fatal("expected publish and clear, no duplicates")
	}
}

func TestPublisherDeclinesRedirectAndAuthorizationRejection(t *testing.T) {
	for _, code := range []int{http.StatusTemporaryRedirect, http.StatusUnauthorized, http.StatusBadRequest} {
		t.Run(http.StatusText(code), func(t *testing.T) {
			var calls atomic.Int32
			p := fixturePublisher(t, func(w http.ResponseWriter, _ *http.Request) {
				calls.Add(1)
				w.Header().Set("Location", "https://never-follow.invalid/not-now-playing")
				w.WriteHeader(code)
			})
			defer p.client.CloseIdleConnections()
			result := p.put(context.Background(), []byte(`{"decks":[]}`), time.Now())
			if result.ok || !result.permanent || calls.Load() != 1 {
				t.Fatalf("response %d must fail closed without following or replaying", code)
			}
		})
	}
}

func TestPublisherProjectionPrivacyAndStableID(t *testing.T) {
	now := time.Now()
	p := &Publisher{token: demoToken}
	d := ObservedDeck{Deck: 2, Generation: "generation_two", Title: strings.Repeat("Я", 180), Artist: " AC/DC ",
		Until: now.Add(time.Second), DurationSeconds: 0, CoverJPEG: []byte("not-an-image"), CoverKind: "real"}
	bound := true
	sample := Sample{Decks: []ObservedDeck{d}, Bound: func() bool { return bound }}
	a, b := p.project(sample, now), p.project(sample, now.Add(500*time.Millisecond))
	if len(a.Decks) != 1 || len(b.Decks) != 1 || a.Decks[0].TrackID != b.Decks[0].TrackID ||
		!regexp.MustCompile("^[0-9a-f]{64}$").MatchString(a.Decks[0].TrackID) || a.Decks[0].Title != strings.Repeat("Я", 160) ||
		a.Decks[0].Artist != "AC/DC" || a.Decks[0].DurationSeconds != 0 || a.Decks[0].CoverKind != "" {
		t.Fatal("identity, Unicode bounds or missing values not preserved")
	}
	d.Generation = "a_different_generation"
	sample.Decks[0] = d
	n := p.project(sample, now)
	if len(n.Decks) != 1 || n.Decks[0].TrackID == a.Decks[0].TrackID {
		t.Fatal("generation replacement reused identity for the same title")
	}
	for _, input := range []string{"C:\\music\\x.mp3", "/home/dj/Music/song.mp3", "D:/DJ/song.flac", "Music/folder/song.wav", "https://private.invalid/a", "file:secret", "../unsafe", "<script>", "break\u202Etag"} {
		d.Title = input
		sample.Decks[0] = d
		if len(p.project(sample, now).Decks) != 0 {
			t.Fatal("accepted private path, markup or control character")
		}
	}
	d.Title = "Back to a valid song"
	sample.Decks[0] = d
	if len(p.project(sample, now.Add(2*time.Second)).Decks) != 0 {
		t.Fatal("an expired observation was kept")
	}
	bound = false
	if len(p.project(sample, now).Decks) != 0 {
		t.Fatal("disconnected capture leaked old data")
	}
}

func TestPublisherCadenceAndPossibleAmbiguousWrite(t *testing.T) {
	now := time.Now()
	data, next, empty := []byte("1"), []byte("2"), []byte("[]")
	var c cadence
	if !c.ready(now) || c.needs(empty, false, now) || !c.needs(data, true, now) {
		t.Fatal("initial sender must stay silent until a fresh deck exists")
	}
	c.tried(true, now)
	c.record(outcome{ok: true}, data, true, now)
	if c.ready(now.Add(900*time.Millisecond)) || !c.ready(now.Add(time.Second)) ||
		c.needs(data, true, now.Add(5*time.Second)) || !c.needs(next, true, now.Add(5*time.Second)) ||
		!c.needs(data, true, now.Add(10*time.Second)) || !c.needs(empty, false, now.Add(5*time.Second)) {
		t.Fatal("wrong 1s change, 10s heartbeat, or disconnection behavior")
	}
	at := now.Add(5 * time.Second)
	c.tried(false, at)
	c.record(outcome{ok: true}, empty, false, at)
	if c.needs(empty, false, now.Add(time.Hour)) {
		t.Fatal("empty stream must not keep writing after clear")
	}
	at = at.Add(10 * time.Second)
	c.tried(true, at)
	c.record(outcome{retry: 20 * time.Second}, data, true, at)
	if c.ready(at.Add(19*time.Second)) || !c.ready(at.Add(20*time.Second)) ||
		!c.needs(empty, false, at.Add(20*time.Second)) {
		t.Fatal("retry/backoff lost a possibly accepted value or did not honor throttle")
	}
}

func TestCoverCodecAndOriginalPalette(t *testing.T) {
	a, b := paletteFor("5A"), paletteFor("5B")
	if a.first.rgb() != (color.RGBA{R: 255, G: 187, B: 146, A: 255}) ||
		b.first.rgb() != (color.RGBA{R: 255, G: 154, B: 85, A: 255}) || a.angle == b.angle ||
		paletteFor("C# Minor").center != (swatch{0, 0, 38}) {
		t.Fatal("actual Studio wheel values changed")
	}
	x, y := GeneratedCover("5B"), GeneratedCover("5B")
	if !bytes.Equal(x, y) || !validSmallJPEG(x) || bytes.Equal(x, GeneratedCover("5A")) {
		t.Fatal("palette fallback is not bounded, deterministic and distinct")
	}
	img := image.NewRGBA(image.Rect(0, 0, 640, 480))
	img.SetRGBA(1, 1, color.RGBA{R: 200, A: 255})
	var source bytes.Buffer
	if err := png.Encode(&source, img); err != nil {
		t.Fatal(err)
	}
	encoded := RealCover(source.Bytes(), "image/png")
	cfg, err := jpeg.DecodeConfig(bytes.NewReader(encoded))
	if err != nil || cfg.Width != 160 || cfg.Height != 120 || !validSmallJPEG(encoded) ||
		RealCover(source.Bytes(), "image/jpeg") != nil {
		t.Fatal("real cover not re-encoded and proportionally bounded")
	}
}
