package ny27nowplaying

import (
	"context"
	"encoding/json"
	"math"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func tempoPtr(v float64) *float64 { return &v }

func TestNowPlayingNegotiatesAndFallsBackToExactLegacyWithoutExtraRequests(t *testing.T) {
	var requests atomic.Int32
	var captured atomic.Value
	p := fixturePublisher(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPut || r.URL.Path != "/api/internal/now-playing" || r.TLS == nil ||
			r.Header.Get("Authorization") != "Bearer "+demoToken || r.URL.RawQuery != "" {
			t.Error("unexpected writer route or authentication")
		}
		var doc map[string][]map[string]json.RawMessage
		if err := json.NewDecoder(r.Body).Decode(&doc); err != nil || len(doc) != 1 || len(doc["decks"]) != 1 {
			t.Error("invalid live envelope")
			w.WriteHeader(500)
			return
		}
		d := doc["decks"][0]
		if len(d["trackId"]) != 66 || string(d["durationSeconds"]) != "306" || !json.Valid(d["title"]) {
			t.Error("legacy metadata changed")
		}
		if old := captured.Load(); old == nil {
			captured.Store(string(d["trackId"]))
		} else if old.(string) != string(d["trackId"]) {
			t.Error("identity drift on tempo or capability changes")
		}
		call := requests.Add(1)
		if call == 2 {
			for k, want := range map[string]string{
				"bpm": "128.001556396484", "pitchPercent": "0", "key": `"12B"`,
			} {
				if string(d[k]) != want {
					t.Errorf("wrong approved field %s: %s", k, d[k])
				}
			}
			if len(d) != 8 {
				t.Error("unapproved extra field leaked")
			}
			w.Header().Set("Content-Type", "application/json; charset=utf-8")
			w.WriteHeader(http.StatusBadRequest)
			_, _ = w.Write([]byte(`{"error":"invalid_fields"}`))
			return
		}
		for k := range d {
			switch k {
			case "deck", "trackId", "title", "artist", "durationSeconds":
			default:
				t.Errorf("legacy call leaked new or unapproved key %s", k)
			}
		}
		if call == 1 {
			w.Header().Set(tempoCapability, "1")
		}
		w.WriteHeader(http.StatusNoContent)
	})
	defer p.client.CloseIdleConnections()
	var c cadence
	observations := 0
	source := func(ctx context.Context) Sample {
		observations++
		if WantsDeckTempo(ctx) != (observations == 2) {
			t.Fatal("unnegotiated tempo caused extra native reads")
		}
		return Sample{Bound: func() bool { return true }, Decks: []ObservedDeck{{
			Deck: 1, Generation: "opaque_fixture_generation", Title: "Track", Artist: "DJ",
			DurationSeconds: 306, Until: time.Now().Add(time.Second),
			BPM: tempoPtr(128.001556396484), PitchPercent: tempoPtr(0), Key: " 12b ",
		}}}
	}
	if state := p.step(context.Background(), source, &c); state != Active || !c.tempo || requests.Load() != 1 {
		t.Fatal("capability must come only from legacy success")
	}
	// Invoke the next logical step directly to avoid sleeping through the
	// real controller's five-second scheduler in this isolated fixture.
	if state := p.step(context.Background(), source, &c); state != Unavailable || c.tempo ||
		requests.Load() != 2 || c.ready(time.Now()) {
		t.Fatal("legacy schema downgrade did not remain scheduled")
	}
	c.lastOK = time.Now().Add(-keepAlive)
	if state := p.step(context.Background(), source, &c); state != Active || c.tempo || requests.Load() != 3 {
		t.Fatal("no clean legacy recovery without telemetry")
	}
}

func TestTempoProjectionValidatesIndependentlyAndKeepsCoverBoundary(t *testing.T) {
	now := time.Now()
	p := &Publisher{token: demoToken}
	r := ObservedDeck{Deck: 1, Generation: "opaque_generation", Title: "A", DurationSeconds: 223,
		CoverKind: "generated", CoverJPEG: GeneratedCover("5A"), Until: now.Add(time.Second),
		BPM: tempoPtr(math.NaN()), PitchPercent: tempoPtr(-101), Key: "../not-a-key"}
	s := Sample{Bound: func() bool { return true }, Decks: []ObservedDeck{r}}
	out := p.project(s, now)
	if len(out.Decks) != 1 || out.Decks[0].BPM != nil || out.Decks[0].PitchPercent != nil || out.Decks[0].Key != "" ||
		out.Decks[0].DurationSeconds != 223 || len(out.Decks[0].CoverJPEG) == 0 {
		t.Fatal("invalid optional metadata affected title/duration/cover")
	}
	r.BPM, r.PitchPercent, r.Key = tempoPtr(147), tempoPtr(150), " 5b "
	s.Decks[0] = r
	b, err := marshalBudget(p.project(s, now))
	if err != nil || !strings.Contains(string(b), `"bpm":147`) || !strings.Contains(string(b), `"pitchPercent":150`) ||
		!strings.Contains(string(b), `"key":"5B"`) {
		t.Fatal("valid local deck telemetry did not reach the safe projection")
	}
	for _, forbidden := range []string{"energy", "fader", "channels", "Position", "controls", "sourceId", "generation", "ssh", "audio"} {
		if strings.Contains(strings.ToLower(string(b)), strings.ToLower(`"`+forbidden+`"`)) {
			t.Fatal("private or unverified field in public JSON")
		}
	}
	for _, key := range []string{"13A", "01A", "+1A", "notCamelot", "B1", "1AA", "9D", "10Ａ"} {
		if publicCamelotKey(key) != "" {
			t.Fatal("non-Camelot key accepted")
		}
	}
}

func TestTempoSchemaFallbackRequiresItsExactStatusShape(t *testing.T) {
	for _, row := range []struct {
		status     int
		kind, body string
	}{
		{http.StatusUnauthorized, "application/json", `{"error":"invalid_fields"}`},
		{http.StatusBadRequest, "text/plain", `{"error":"invalid_fields"}`},
		{http.StatusBadRequest, "application/json", `{"error":"wrong_token"}`},
		{http.StatusBadRequest, "application/json", `{"error":"invalid_fields","extra":"x"}`},
	} {
		p := fixturePublisher(t, func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set(tempoCapability, "1")
			w.Header().Set("Content-Type", row.kind)
			w.WriteHeader(row.status)
			_, _ = w.Write([]byte(row.body))
		})
		a := p.putWithTempo(context.Background(), []byte(`{"decks":[]}`), time.Now(), true)
		p.client.CloseIdleConnections()
		if !a.permanent || a.legacy || a.tempo {
			t.Fatal("unrelated failure weakened authentication or schema")
		}
	}
}

func TestTempoCadenceDebouncesSubDisplayJitterButNeverConfusesUnknownAndTrueZero(t *testing.T) {
	p := &Publisher{token: demoToken}
	now := time.Now()
	b := func(bpm, pitch *float64, gen string, dur int) []byte {
		t.Helper()
		s := Sample{Bound: func() bool { return true }, Decks: []ObservedDeck{{
			Deck: 1, Generation: gen, Title: "Same name", DurationSeconds: dur, Until: now.Add(time.Second),
			BPM: bpm, PitchPercent: pitch, Key: "6A",
		}}}
		out, err := marshalBudget(p.project(s, now))
		if err != nil {
			t.Fatal(err)
		}
		return out
	}
	before := b(tempoPtr(128.0001), tempoPtr(.001), "fixture_generation_a", 184)
	var c cadence
	c.record(outcome{ok: true, tempo: true}, before, true, now)
	near := b(tempoPtr(128.0004), tempoPtr(.002), "fixture_generation_a", 184)
	if c.needs(near, true, now.Add(5*time.Second)) || !c.needs(near, true, now.Add(10*time.Second)) {
		t.Fatal("sub-display BPM/pitch jitter adds new sends or blocks normal heartbeat")
	}
	for _, different := range [][]byte{
		b(tempoPtr(129), tempoPtr(.001), "fixture_generation_a", 184),
		b(tempoPtr(128.0001), tempoPtr(0), "fixture_generation_a", 184),
		b(tempoPtr(128.0001), nil, "fixture_generation_a", 184),
		b(tempoPtr(128.0001), tempoPtr(.001), "fixture_generation_b", 184),
		b(tempoPtr(128.0001), tempoPtr(.001), "fixture_generation_a", 185),
	} {
		if !c.needs(different, true, now.Add(5*time.Second)) {
			t.Fatal("real tempo/zero/absence or track metadata change was deduplicated")
		}
	}
}
