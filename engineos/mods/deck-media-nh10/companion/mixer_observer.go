package main

import (
	"encoding/json"
	"io"
	"math"
	"net/http"
	"strings"
	"time"
)

const mixerFresh = 1500 * time.Millisecond

type mixerValues struct {
	CH1     *float64 `json:"ch1"`
	CH2     *float64 `json:"ch2"`
	Cross   *float64 `json:"crossfader"`
	Enabled *bool    `json:"crossfaderEnabled"`
}

type deckLights struct {
	Slip1          *bool    `json:"slip1,omitempty"`
	Slip2          *bool    `json:"slip2,omitempty"`
	WarningSeconds *float64 `json:"warningSeconds,omitempty"`
	PeriodMS       int      `json:"periodMs,omitempty"`
	PhaseMS        int      `json:"phaseMs"`
}

type padCell struct {
	Label  string `json:"label"`
	Color  string `json:"color"`
	Active bool   `json:"active"`
}

type padBank struct {
	Mode   string    `json:"mode"`
	Offset int       `json:"offset"`
	Cells  []padCell `json:"cells"`
}

type mixerSample struct {
	Pads   []*padBank  `json:"pads,omitempty"`
	Lights *deckLights `json:"lights,omitempty"`
	mixerValues
	Version    int   `json:"version"`
	ObservedAt int64 `json:"observedAt"`
}

type mixerState struct {
	mixerSample
	received time.Time
}

type mixerStatus struct {
	Pads   []*padBank  `json:"-"`
	Lights *deckLights `json:"-"`
	mixerValues
	Source string `json:"source"`
	AgeMS  int64  `json:"ageMs"`
}

func mixerPosition(v *float64) bool {
	return v == nil || !math.IsNaN(*v) && !math.IsInf(*v, 0) && *v >= 0 && *v <= 1
}

func (m mixerValues) any() bool {
	return m.CH1 != nil || m.CH2 != nil || m.Cross != nil || m.Enabled != nil
}

func (s *store) mixerWrite(in mixerSample, now time.Time) bool {
	at := time.UnixMilli(in.ObservedAt)
	if in.Version != 1 || now.Sub(at) < 0 || now.Sub(at) >= mixerFresh ||
		!mixerPosition(in.CH1) || !mixerPosition(in.CH2) || !mixerPosition(in.Cross) {
		return false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.mixer.received.IsZero() && now.Sub(s.mixer.received) >= 0 && now.Sub(s.mixer.received) < mixerFresh &&
		in.ObservedAt <= s.mixer.ObservedAt {
		// Duplicate/out-of-order observations cannot renew the age.
		return true
	}
	s.mixer = mixerState{mixerSample: in, received: now}
	return true
}

func (s *store) mixerRead(now time.Time) *mixerStatus {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.mixer.received.IsZero() || !s.mixer.mixerValues.any() {
		return nil
	}
	age := now.Sub(time.UnixMilli(s.mixer.ObservedAt))
	receiptAge := now.Sub(s.mixer.received)
	if age < 0 || age >= mixerFresh || receiptAge < 0 || receiptAge >= mixerFresh {
		return nil
	}
	return &mixerStatus{Pads: s.mixer.Pads, Lights: s.mixer.Lights, mixerValues: s.mixer.mixerValues, Source: "nh10-planck", AgeMS: age.Milliseconds()}
}

// Called only from the same loopback/Host/Origin-guarded private publisher as
// the passive QML metadata observer. This sets no Engine property.
func (s *store) publishMixer(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost || strings.TrimSpace(strings.SplitN(r.Header.Get("Content-Type"), ";", 2)[0]) != "application/json" {
		http.Error(w, "local QML JSON POST required", http.StatusMethodNotAllowed)
		return
	}
	var in mixerSample
	d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
	d.DisallowUnknownFields()
	err := d.Decode(&in)
	if err != nil || d.Decode(new(any)) != io.EOF ||
		(len(in.Pads) == 0 && r.ContentLength > 512) || (len(in.Pads) != 0 && len(in.Pads) != 2) ||
		!s.mixerWrite(in, time.Now()) {
		http.Error(w, "invalid mixer snapshot", http.StatusBadRequest)
		return
	}
	jsonReply(w, map[string]any{"version": 1, "deckLightsV1": true, "deckPadsV1": true})
}
