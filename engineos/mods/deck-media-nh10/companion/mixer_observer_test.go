package main

import (
	"encoding/json"
	"net/http/httptest"
	"reflect"
	"strconv"
	"strings"
	"testing"
	"time"
)

func TestMixerPositionsOnlyLocalAndFresh(t *testing.T) {
	s := newStore(nil)
	now := time.Now().Truncate(time.Millisecond)
	req := func(address, method, path, body, origin string) *httptest.ResponseRecorder {
		r := localRequest(method, address, path, strings.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		if origin != "" {
			r.Header.Set("Origin", origin)
		}
		w := httptest.NewRecorder()
		h := s.publisher(address)
		if address == readAddress {
			h = s.reader(address)
		}
		h.ServeHTTP(w, r)
		return w
	}
	route := "/snapshot-mixer"
	in := `{"version":1,"observedAt":` + strconv.FormatInt(now.UnixMilli(), 10) + `,"ch1":0,"ch2":0.7,"crossfader":1,"crossfaderEnabled":false}`
	if req(publishAddress, "POST", route, in, "https://elsewhere.test").Code != 403 ||
		req(readAddress, "POST", route, in, "").Code != 405 || req(publishAddress, "GET", route, "", "").Code != 405 {
		t.Fatal("unexpected cross-origin or route access")
	}
	if req(publishAddress, "POST", route, in, "").Code != 200 {
		t.Fatal("local read-only observer rejected")
	}
	body := req(readAddress, "GET", "/status", "", "").Body.String()
	for _, w := range []string{`"deckMixerV1"`, `"source":"nh10-planck"`, `"ch1":0`, `"ch2":0.7`, `"crossfader":1`, `"crossfaderEnabled":false`} {
		if !strings.Contains(body, w) {
			t.Fatalf("lost real zero/false or position %s: %s", w, body)
		}
	}
	if strings.Contains(body, "observedAt") || strings.Contains(body, "/Engine/") {
		t.Fatal("leaked private URL/timestamp")
	}
	if s.mixerRead(now.Add(mixerFresh)) != nil {
		t.Fatal("stale physical position")
	}
	for _, data := range []string{
		strings.Replace(in, `"ch2":0.7`, `"ch2":1.01`, 1),
		strings.Replace(in, `"ch2":0.7`, `"ch2":"0.7"`, 1),
		strings.Replace(in, `"crossfaderEnabled":false`, `"crossfaderEnabled":0`, 1),
		strings.Replace(in, `"crossfaderEnabled":false`, `"postCrossfadeLevel":0.4`, 1),
		in + strings.Repeat(" ", 515),
	} {
		if w := req(publishAddress, "POST", route, data, ""); w.Code != 400 {
			t.Fatalf("invalid frame accepted: %d", w.Code)
		}
	}
}

func TestMixerReadDoesNotRequireLoadedTrackOrReuseUnobservedFaders(t *testing.T) {
	s := newStore(nil)
	now := time.UnixMilli(1720000000000)
	x := .25
	first := mixerSample{mixerValues: mixerValues{Cross: &x}, Version: 1, ObservedAt: now.UnixMilli()}
	if !s.mixerWrite(first, now) {
		t.Fatal("valid observation rejected")
	}
	if got := s.mixerRead(now); got == nil || got.CH1 != nil || got.CH2 != nil || *got.Cross != x {
		t.Fatal("unavailable value was invented")
	}
	if len(s.status(now)) != 0 {
		t.Fatal("mixer requires no track")
	}
	zero := 0.
	if !s.mixerWrite(mixerSample{mixerValues: mixerValues{CH1: &zero}, Version: 1, ObservedAt: now.Add(10 * time.Millisecond).UnixMilli()}, now.Add(10*time.Millisecond)) {
		t.Fatal("missing channels are allowed")
	}
	if got := s.mixerRead(now.Add(10 * time.Millisecond)); got == nil || got.CH1 == nil || *got.CH1 != 0 || got.Cross != nil {
		t.Fatal("stale field was retained")
	}
	_ = s.mixerWrite(first, now.Add(20*time.Millisecond))
	if got := s.mixerRead(now.Add(20 * time.Millisecond)); got == nil || got.Cross != nil {
		t.Fatal("late replay replaced current frame")
	}
	_ = s.mixerWrite(mixerSample{Version: 1, ObservedAt: now.Add(30 * time.Millisecond).UnixMilli()}, now.Add(30*time.Millisecond))
	if got := s.mixerRead(now.Add(30 * time.Millisecond)); got != nil {
		t.Fatal("all-null source must clear")
	}
}

func TestMixerDeckLightsNegotiation(t *testing.T) {
	s := newStore(nil)
	body := `{"version":1,"observedAt":` + strconv.FormatInt(time.Now().UnixMilli(), 10) + `,"ch1":0.1,"lights":{"slip1":true,"slip2":false,"warningSeconds":0,"phaseMs":123,"periodMs":960}}`
	r := localRequest("POST", publishAddress, "/snapshot-mixer", strings.NewReader(body))
	r.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	s.publisher(publishAddress).ServeHTTP(w, r)
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"deckLightsV1":true`) {
		t.Fatal(w.Body.String())
	}
	out := httptest.NewRecorder()
	s.reader(readAddress).ServeHTTP(out, localRequest("GET", readAddress, "/status", strings.NewReader("")))
	for _, field := range []string{`"deckLightsV1"`, `"slip1":true`, `"slip2":false`, `"warningSeconds":0`, `"periodMs":960`} {
		if !strings.Contains(out.Body.String(), field) {
			t.Fatal(out.Body.String())
		}
	}
	if strings.Contains(out.Body.String(), `"lights":`) {
		t.Fatal("unexpected field on legacy mixer wire")
	}
}

func TestMixerPadBanksWithoutLoadedTracks(t *testing.T) {
	s := newStore(nil)
	now := time.Now().UnixMilli()
	frame := mixerSample{Version: 1, ObservedAt: now, Pads: []*padBank{
		{Mode: "ROLL", Cells: []padCell{{Label: "1/8"}, {Label: "1/4T"}, {Label: "1/4"}, {Label: "1/2T"}}},
		{Mode: "CUES", Offset: 4, Cells: []padCell{{Label: "Cue 5", Color: "#F4D338", Active: true}, {}, {}, {}}},
	}}
	pos := 0.5
	frame.Cross = &pos
	b, err := json.Marshal(frame)
	if err != nil {
		t.Fatal(err)
	}
	r := localRequest("POST", publishAddress, "/snapshot-mixer", strings.NewReader(string(b)))
	r.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	s.publisher(publishAddress).ServeHTTP(w, r)
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"deckPadsV1":true`) {
		t.Fatal(w.Body.String())
	}
	w = httptest.NewRecorder()
	s.reader(readAddress).ServeHTTP(w, localRequest("GET", readAddress, "/status", strings.NewReader("")))
	var out struct {
		Pads []*padBank `json:"deckPadsV1"`
	}
	if json.Unmarshal(w.Body.Bytes(), &out) != nil || !reflect.DeepEqual(frame.Pads, out.Pads) {
		t.Fatal(w.Body.String())
	}
}
