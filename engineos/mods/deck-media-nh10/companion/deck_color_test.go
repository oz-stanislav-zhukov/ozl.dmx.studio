package main

import (
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestDeckColorNeverInvalidatesMetadata(t *testing.T) {
	for _, tc := range []struct{ wire, want string }{
		{`"#A0fe31"`, "#A0FE31"}, {`"#000000"`, "#000000"},
		{`"#fff"`, ""}, {`"#001122ff"`, ""}, {`" #00ff00"`, ""}, {`"#00ff00\n"`, ""},
		{`"#;00000"`, ""}, {`"var(--accent)"`, ""}, {`{"r":1}`, ""}, {`42`, ""}, {`null`, ""},
	} {
		var v sample
		if err := json.Unmarshal([]byte(`{"title":"keep","deckColor":`+tc.wire+`}`), &v); err != nil || v.Title != "keep" || string(v.DeckColor) != tc.want {
			t.Errorf("optional %s: got %q, title %q, err %v", tc.wire, v.DeckColor, v.Title, err)
		}
	}
}

func TestDeckColorCurrentGenerationPerDeck(t *testing.T) {
	s := newStore(nil)
	start := time.Now()
	post := func(after time.Duration, deck int, ref, state, color string) string {
		t.Helper()
		at := start.Add(after)
		v := fixtureSample(at, deck, ref)
		v.State = state
		if color != "" {
			if err := json.Unmarshal([]byte(color), &v.DeckColor); err != nil {
				t.Fatal(err)
			}
		}
		out, err := s.ingest(v, at)
		if err != nil {
			t.Fatal(err)
		}
		gen, _ := out["generation"].(string)
		return gen
	}
	a := post(0, 1, "A", "loaded", `"#66aa12"`)
	b := post(0, 2, "B", "loaded", `"#ad3248"`)
	if a == "" || b == "" || a == b {
		t.Fatal("ambiguous initial generations")
	}
	if got := post(100*time.Millisecond, 1, "A", "loaded", `"#5500aa"`); got != a {
		t.Fatal("color is not track identity")
	}
	check := func(after time.Duration, wantA, wantB deckRGB) {
		t.Helper()
		rows := s.status(start.Add(after))
		if len(rows) != 2 || rows[0].DeckColor != wantA || rows[1].DeckColor != wantB || rows[1].Generation != b {
			t.Fatalf("wrong pair: %+v", rows)
		}
	}
	check(150*time.Millisecond, "#5500AA", "#AD3248")
	post(200*time.Millisecond, 1, "A", "loaded", `{"css":"do-not-publish"}`)
	check(250*time.Millisecond, "", "#AD3248")
	if got := post(300*time.Millisecond, 1, "NEXT", "loaded", ""); got == "" || got == a {
		t.Fatal("new identity used old generation")
	}
	check(350*time.Millisecond, "", "#AD3248")
	post(400*time.Millisecond, 1, "NEXT", "loading", `"#010203"`)
	rows := s.status(start.Add(450 * time.Millisecond))
	if len(rows) != 1 || rows[0].Deck != 2 || rows[0].DeckColor != "#AD3248" {
		t.Fatal("transition preserved A or disturbed B:", rows)
	}
	if rows := s.status(start.Add(freshFor)); len(rows) != 0 {
		t.Fatal("expired colors still exposed:", rows)
	}
}

func TestDeckColorReaderAndPublisherWire(t *testing.T) {
	s := newStore(nil)
	now := time.Now()
	for i, lit := range []string{`"#aabb01"`, `{"bad":"#aabb01"}`} {
		v := fixtureSample(now.Add(time.Duration(i)*time.Millisecond), 1, "A")
		wire, _ := json.Marshal(v)
		body := strings.TrimSuffix(string(wire), "}") + `,"deckColor":` + lit + "}"
		r := localRequest("POST", publishAddress, "/snapshot", strings.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		s.publisher(publishAddress).ServeHTTP(w, r)
		if w.Code != 200 {
			t.Fatal(w.Code, w.Body.String())
		}
		w = httptest.NewRecorder()
		s.reader(readAddress).ServeHTTP(w, localRequest("GET", readAddress, "/status", nil))
		if w.Code != 200 || !strings.Contains(w.Body.String(), v.Title) ||
			strings.Contains(w.Body.String(), `"deckColor":"#AABB01"`) != (i == 0) ||
			(i == 1 && strings.Contains(w.Body.String(), "deckColor")) {
			t.Fatal(w.Code, w.Body.String())
		}
	}
}
