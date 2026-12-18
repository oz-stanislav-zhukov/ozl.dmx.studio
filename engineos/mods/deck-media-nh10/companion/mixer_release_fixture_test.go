package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestMixerReleaseStatusStartsEmptyAndExpires(t *testing.T) {
	s := newStore(nil)
	h := s.reader(readAddress)
	status := func() map[string]json.RawMessage {
		t.Helper()
		w := httptest.NewRecorder()
		h.ServeHTTP(w, localRequest(http.MethodGet, readAddress, "/status", nil))
		var body map[string]json.RawMessage
		if w.Code != http.StatusOK || json.Unmarshal(w.Body.Bytes(), &body) != nil ||
			len(body["deckMediaV1"]) == 0 || strings.Contains(w.Body.String(), "/Engine/") {
			t.Fatal("base companion status not available")
		}
		return body
	}
	if _, exists := status()["deckMixerV1"]; exists {
		t.Fatal("fresh helper must not invent a default fader state")
	}
	zero, one, mid, enabled := 0.0, 1.0, .5, true
	now := time.Now().Truncate(time.Millisecond)
	sample := mixerSample{
		mixerValues: mixerValues{CH1: &zero, CH2: &one, Cross: &mid, Enabled: &enabled},
		Version:     1, ObservedAt: now.UnixMilli(),
	}
	future := sample
	future.ObservedAt++
	if s.mixerWrite(future, now) || !s.mixerWrite(sample, now) {
		t.Fatal("future rejected, actual frame accepted")
	}
	if s.mixerRead(now.Add(-time.Millisecond)) != nil || s.mixerRead(now.Add(mixerFresh)) != nil {
		t.Fatal("clock moved or missed samples must expire")
	}
	b := status()["deckMixerV1"]
	var got mixerStatus
	if json.Unmarshal(b, &got) != nil || got.Source != "nh10-planck" || got.AgeMS < 0 ||
		got.CH1 == nil || *got.CH1 != 0 || got.CH2 == nil || *got.CH2 != 1 ||
		got.Cross == nil || *got.Cross != .5 || got.Enabled == nil || !*got.Enabled {
		t.Fatal("a true position or mode was lost")
	}
	// No sleeps or hardware: set the synthetic receipt and sample safely beyond
	// freshness, then exercise the existing local read-only GET handler again.
	s.mu.Lock()
	s.mixer.received = now.Add(-2 * mixerFresh)
	s.mixer.ObservedAt = s.mixer.received.UnixMilli()
	s.mu.Unlock()
	if _, exists := status()["deckMixerV1"]; exists {
		t.Fatal("expired values must not stay in /status")
	}
}
