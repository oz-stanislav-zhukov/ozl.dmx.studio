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

func TestEngineMediaDeckColorAPI(t *testing.T) {
	const clockA = `{"deck":1,"sourceId":"local:1","observedAgeMs":10,"stale":false}`
	const clockB = `{"deck":2,"sourceId":"local:2","observedAgeMs":10,"stale":false}`
	const body = `{"deckError":"","decksAgeMs":20,"decks":[` + clockA + "," + clockB + "]}"
	var clockBody, mediaBody atomic.Value
	clockBody.Store(body)
	clock := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		jsonFixture(w, clockBody.Load().(string))
	}))
	defer clock.Close()
	companion := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" || r.URL.Path != "/status" {
			t.Errorf("unexpected media request: %s %s", r.Method, r.URL.Path)
		}
		jsonFixture(w, mediaBody.Load().(string))
	}))
	defer companion.Close()
	c := testConfig(clock)
	c.MediaEndpoint = func() (string, string, uint64) { return companion.URL, "127.0.0.1:17846", 1 }
	app := New(c)
	report := func(gen, color, source string, age int) {
		t.Helper()
		a := map[string]any{"deck": 1, "sourceId": source, "generation": gen, "ageMs": age, "title": "keep A"}
		if color != "" {
			a["deckColor"] = json.RawMessage(color)
		}
		b := map[string]any{"deck": 2, "sourceId": "local:2", "generation": "B1", "ageMs": 8, "title": "keep B", "deckColor": "#3190bb"}
		payload, err := json.Marshal(map[string]any{"deckMediaV1": map[string]any{"decks": []any{a, b}}})
		if err != nil {
			t.Fatal(err)
		}
		mediaBody.Store(string(payload))
	}
	await := func(gen, color string) {
		t.Helper()
		var last string
		for until := time.Now().Add(3 * time.Second); time.Now().Before(until); time.Sleep(12 * time.Millisecond) {
			out := requestMedia(app, "GET", "/api/status", nil)
			last = out.Body.String()
			if out.Code != 200 {
				continue
			}
			var parsed struct {
				Media struct {
					Decks []struct {
						Deck       int
						Generation string
						Title      string
						DeckColor  *string
					} `json:"decks"`
				} `json:"deckMediaV1"`
			}
			if json.Unmarshal(out.Body.Bytes(), &parsed) != nil {
				continue
			}
			count := len(parsed.Media.Decks)
			wantCount := 2
			if gen == "" {
				wantCount = 1
			}
			if count != wantCount {
				continue
			}
			var okA, okB bool
			for _, d := range parsed.Media.Decks {
				switch d.Deck {
				case 1:
					okA = d.Generation == gen && d.Title == "keep A" &&
						((color == "" && d.DeckColor == nil) || (d.DeckColor != nil && *d.DeckColor == color))
				case 2:
					okB = d.Generation == "B1" && d.Title == "keep B" && d.DeckColor != nil && *d.DeckColor == "#3190BB"
				}
			}
			if okB && (gen == "" || okA) {
				return
			}
		}
		t.Fatalf("wanted A=(%q,%q), B=(B1,#3190BB); got %s", gen, color, last)
	}

	report("A1", `"#ff8a31"`, "local:1", 20)
	await("A1", "#FF8A31")
	report("A1", `"#de26ef"`, "local:1", 20)
	await("A1", "#DE26EF")
	report("A1", `{"r":0.5}`, "local:1", 20)
	await("A1", "")
	report("A2", "", "local:1", 20)
	await("A2", "")
	report("A2", `"#0011aa"`, "peer:1", 20)
	await("", "")
	report("A3", `"#112233"`, "local:1", 10)
	await("A3", "#112233")
	report("A3", `"#112233"`, "local:1", 10000)
	await("", "")
	clockBody.Store(strings.Replace(body, `"observedAgeMs":10,`, "", 1))
	report("A4", `"#aabbcc"`, "local:1", 20)
	await("A4", "")
	clockBody.Store(strings.Replace(body, `,"stale":false`, "", 1))
	report("A5", `"#aabbcc"`, "local:1", 20)
	await("A5", "")
	clockBody.Store(strings.Replace(body, `"stale":false`, `"stale":true`, 1))
	await("", "")
}
