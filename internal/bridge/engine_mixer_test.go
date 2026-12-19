package bridge

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

const mixerReport = `{"deckMediaV1":{"decks":[]},"deckMixerV1":{"source":"nh10-planck","ageMs":5,"ch1":0,"ch2":0.35,"crossfader":1,"crossfaderEnabled":false}}`

func TestMixerShowsWithNoTrackWithoutChangingClockAPI(t *testing.T) {
	h, _ := bridgeWithMedia(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" || r.URL.Path != "/status" || r.Host != "127.0.0.1:17846" || r.URL.RawQuery != "" {
			t.Errorf("unexpected probe request: %s %s", r.Method, r.URL.Path)
		}
		jsonFixture(w, strings.TrimSuffix(mixerReport, "}")+`,"deckLightsV1":{"slip1":true,"slip2":false,"warningSeconds":0,"phaseMs":42,"periodMs":1000}}`)
	})
	for until := time.Now().Add(2 * time.Second); time.Now().Before(until); time.Sleep(25 * time.Millisecond) {
		resp := requestMedia(h, "GET", "/api/status", nil)
		var got struct {
			DecksAgeMS int
			Running    bool
			Engine     struct{ DeckMixer *deckMixerFrame }
		}
		if resp.Code != 200 || json.Unmarshal(resp.Body.Bytes(), &got) != nil {
			t.Fatal("status unavailable")
		}
		m := got.Engine.DeckMixer
		if m == nil {
			continue
		}
		if l := m.Lights; l == nil || l.Slip1 == nil || !*l.Slip1 || l.Slip2 == nil || *l.Slip2 || l.WarningSeconds == nil || *l.WarningSeconds != 0 || l.PhaseMS != 42 || l.PeriodMS != 1000 {
			t.Fatal("missing or incorrect deck lights")
		}
		if m.CH1 == nil || *m.CH1 != 0 || m.CH2 == nil || *m.CH2 != .35 || m.Cross == nil || *m.Cross != 1 || m.Enabled == nil || *m.Enabled ||
			m.AgeMS == nil || *m.AgeMS < 5 || m.Source != "nh10-planck" || got.DecksAgeMS != 20 || got.Running {
			t.Fatal("bad mix or clock changed")
		}
		return
	}
	t.Fatal("mixer was tied to the presence of a track")
}

func TestMixerProjectionIndependentAndBoundedAcrossAges(t *testing.T) {
	const base = `{"source":"nh10-planck","ageMs":1,"ch1":null,"ch2":0.3,"crossfader":null,"crossfaderEnabled":null}`
	m := decodeDeckMixer([]byte(base))
	if m == nil || m.CH1 != nil || m.CH2 == nil || agedDeckMixer(m, 1499*time.Millisecond) != nil || agedDeckMixer(m, -time.Millisecond) != nil {
		t.Fatal("partial or stale normalization")
	}
	out := mergeDeckMixer([]byte(`{"engine":{"keepExisting":7},"other":12}`), agedDeckMixer(m, 200*time.Millisecond))
	if !strings.Contains(string(out), `"keepExisting":7`) || !strings.Contains(string(out), `"ageMs":201`) {
		t.Fatal(string(out))
	}
	for _, v := range []string{
		strings.Replace(base, `"ageMs":1`, `"ageMs":-1`, 1),
		strings.Replace(base, `"ageMs":1`, `"ageMs":null`, 1),
		strings.Replace(base, `"ch2":0.3`, `"ch2":101`, 1),
		strings.Replace(base, `"ch2":0.3`, `"ch2":"0.3"`, 1),
		strings.Replace(base, `"ch2":0.3`, `"ch2":null`, 1),
		strings.Replace(base, `"source":"nh10-planck"`, `"source":"audio-rms"`, 1),
		strings.Replace(base, `"ch2":0.3`, `"postCrossfadeLevel":0.3`, 1),
	} {
		if decodeDeckMixer([]byte(v)) != nil {
			t.Fatalf("invalid mixer passed: %s", v)
		}
	}
}

const ordinaryMixerFixture = `{"engine":{"deckMixer":{"source":"nh10-planck","ageMs":0,"ch1":0.75},"keepExisting":7},"running":false,"decksAgeMs":20}`

func TestOrdinaryHelperMixerNeverWins(t *testing.T) {
	clock := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" || r.URL.Path != "/status" || r.Host != "127.0.0.1:17834" {
			t.Errorf("ordinary status route changed: %s %s", r.Method, r.URL.Path)
		}
		jsonFixture(w, ordinaryMixerFixture)
	}))
	defer clock.Close()
	for _, tc := range []struct {
		name        string
		configured  bool
		authority   string
		mediaStatus int
		mediaReport string
		want        bool
	}{
		{name: "not configured"},
		{name: "authority unavailable", configured: true},
		{name: "denied companion", configured: true, authority: "127.0.0.1:17846", mediaStatus: 403},
		{name: "legacy companion", configured: true, authority: "127.0.0.1:17846", mediaStatus: 200,
			mediaReport: `{"deckMediaV1":{"decks":[]}}`},
		{name: "stale companion", configured: true, authority: "127.0.0.1:17846", mediaStatus: 200,
			mediaReport: strings.Replace(mixerReport, `"ageMs":5`, `"ageMs":1500`, 1)},
		{name: "verified companion wins", configured: true, authority: "127.0.0.1:17846", mediaStatus: 200,
			mediaReport: mixerReport, want: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			called := make(chan struct{}, 1)
			media := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if tc.authority == "" || r.Host != tc.authority || r.Method != "GET" || r.URL.Path != "/status" {
					t.Error("unexpected companion route")
					http.NotFound(w, r)
					return
				}
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(tc.mediaStatus)
				_, _ = w.Write([]byte(tc.mediaReport))
				select {
				case called <- struct{}{}:
				default:
				}
			}))
			defer media.Close()
			c := testConfig(clock)
			if tc.configured {
				c.MediaEndpoint = func() (string, string, uint64) { return media.URL, tc.authority, 1 }
			}
			h := New(c)
			needCall := tc.configured && tc.authority != ""
			acked := false
			later := 0
			for until := time.Now().Add(2 * time.Second); time.Now().Before(until); time.Sleep(10 * time.Millisecond) {
				res := requestMedia(h, "GET", "/api/status", nil)
				var doc struct {
					DecksAgeMS int
					Engine     struct {
						KeepExisting int
						DeckMixer    *deckMixerFrame
					}
				}
				if res.Code != 200 || json.Unmarshal(res.Body.Bytes(), &doc) != nil ||
					doc.DecksAgeMS != 20 || doc.Engine.KeepExisting != 7 {
					t.Fatal("ordinary helper status changed")
				}
				if m := doc.Engine.DeckMixer; m != nil {
					if !tc.want || m.CH1 == nil || *m.CH1 != 0 || m.Cross == nil || *m.Cross != 1 {
						t.Fatal("ordinary, stale or unrecognized mixer escaped projection")
					}
					return
				}
				select {
				case <-called:
					acked = true
				default:
				}
				if !tc.want && (!needCall || acked && later >= 5) {
					return
				}
				if acked {
					later++
				}
			}
			t.Fatal("companion fixture did not settle")
		})
	}
}

func TestDeckMixerProjectionPreservesContractAndBounds(t *testing.T) {
	for _, s := range []string{
		`{ "decks":[], "engine":{"keepExisting":7}}`,
		`{"decks":[]}`,
		`{"engine":[]} `,
		`{"engine":null}`,
	} {
		if out := mergeDeckMixer([]byte(s), nil); string(out) != s {
			t.Fatal("unchanged legacy status lost byte-for-byte compatibility")
		}
	}
	const prefix, suffix = `{"engine":{"deckMixer":null},"blob":"`, `"}`
	withLargeField := prefix + strings.Repeat("a", statusResponseLimit-len(prefix)-len(suffix)) + suffix
	if len(withLargeField) != statusResponseLimit {
		t.Fatalf("limit fixture length=%d", len(withLargeField))
	}
	mixer := decodeDeckMixer([]byte(`{"source":"nh10-planck","ageMs":5,"ch1":0.2}`))
	out := mergeDeckMixer([]byte(withLargeField), mixer)
	if len(out) == 0 || len(out) > statusResponseLimit || !json.Valid(out) || strings.Contains(string(out), `"deckMixer"`) {
		t.Fatal("oversize optional insertion did not preserve sanitized normal status")
	}
	if mergeDeckMixer([]byte(withLargeField+" "), nil) != nil || mergeDeckMixer([]byte(`{"engine":`), nil) != nil {
		t.Fatal("invalid or unbounded status")
	}
}

func TestMixerClearsOnCompanionRevision(t *testing.T) {
	clock := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		jsonFixture(w, ordinaryMixerFixture)
	}))
	defer clock.Close()
	owner := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		jsonFixture(w, mixerReport)
	}))
	defer owner.Close()
	var detached atomic.Bool
	c := testConfig(clock)
	c.MediaEndpoint = func() (string, string, uint64) {
		if detached.Load() {
			return "", "", 2
		}
		return owner.URL, "127.0.0.1:17846", 1
	}
	h := New(c)
	for until := time.Now().Add(2 * time.Second); time.Now().Before(until); time.Sleep(10 * time.Millisecond) {
		first := requestMedia(h, "GET", "/api/status", nil)
		if first.Code != 200 {
			t.Fatal("status unavailable")
		}
		if !strings.Contains(first.Body.String(), `"deckMixer"`) {
			continue
		}
		detached.Store(true)
		second := requestMedia(h, "GET", "/api/status", nil)
		if second.Code != 200 || !strings.Contains(second.Body.String(), `"keepExisting":7`) ||
			strings.Contains(second.Body.String(), `"deckMixer"`) {
			t.Fatal("mixer from detached companion was reused")
		}
		return
	}
	t.Fatal("verified companion did not give a sample")
}

func TestMixerRejectsInvalidSuccessfulDMXStatus(t *testing.T) {
	for _, tc := range []struct {
		status int
		body   string
	}{
		{http.StatusCreated, ordinaryMixerFixture},
		{http.StatusOK, ordinaryMixerFixture + strings.Repeat(" ", statusResponseLimit)},
		{http.StatusOK, `{"status":`},
	} {
		up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(tc.status)
			_, _ = w.Write([]byte(tc.body))
		}))
		got := requestMedia(New(testConfig(up)), "GET", "/api/status", nil)
		up.Close()
		if got.Code != http.StatusBadGateway || strings.Contains(got.Body.String(), `"deckMixer"`) {
			t.Fatal("invalid upstream status was exposed")
		}
	}
}
