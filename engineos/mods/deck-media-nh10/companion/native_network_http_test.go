package main

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"ozl.deck-media/nativewave"
)

func TestOwnedNetworkSnapshotAndGenerationHTTP(t *testing.T) {
	const owner = "f1234567-89ab-cdef-0123-456789abcdef"
	const remote = "f1234567-89ab-cdef-0123-456789abcdee"
	const netRef = "net://" + owner + "/MY USB/Tracks/private-trk.flac"
	s := newStore(nil)
	calls := 0
	// Exact mount+DB read is covered independently. Here use a synthetic
	// worker payload to verify the unchanged bridge wire and invalidation.
	bands := []byte{20, 1, 3, 1, 5, 61}
	s.readWave = func(ctx context.Context, track nativewave.LocalTrack) (nativewave.MatchedOverview, error) {
		calls++
		if track.MediaRef != netRef || track.OwnNetworkID != owner || !nativewave.Eligible(track) {
			t.Error("wrong track delegated to worker")
			return nativewave.MatchedOverview{}, nativewave.ErrUnavailable
		}
		return nativewave.MatchedOverview{TrackID: 41, Overview: nativewave.Overview{
			SampleRate: 48000, TrackSamples: 480000, SamplesPerBin: 240000, Bands: bands,
		}}, nil
	}
	at := time.Now().Add(-1400 * time.Millisecond)
	snapshot := func(id, ref string, when time.Time) string {
		t.Helper()
		in := fixtureSample(when, 1, ref)
		in.LocalTrackURI, in.LocalNetworkID, in.Duration = "", id, 10000
		b, err := json.Marshal(in)
		if err != nil {
			t.Fatal(err)
		}
		req := localRequest("POST", publishAddress, "/snapshot", strings.NewReader(string(b)))
		req.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		s.publisher(publishAddress).ServeHTTP(w, req)
		var reply struct {
			Generation string
		}
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &reply) != nil || reply.Generation == "" {
			t.Fatalf("fixture heartbeat invalid: %d", w.Code)
		}
		return reply.Generation
	}
	reader := func(path string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		s.reader(readAddress).ServeHTTP(w, localRequest("GET", readAddress, path, nil))
		return w
	}
	before := snapshot(remote, netRef, at)
	snapshot(remote, netRef, at.Add(550*time.Millisecond))
	if len(s.waveJobs) != 0 {
		t.Fatal("remote owner unexpectedly allowed a catalog lookup")
	}
	if snapshot(owner, netRef, at.Add(600*time.Millisecond)) != before || len(s.waveJobs) != 0 {
		t.Fatal("new owner proof must be observed on two separate heartbeats")
	}
	time.Sleep(550 * time.Millisecond)
	if snapshot(owner, netRef, at.Add(650*time.Millisecond)) != before || len(s.waveJobs) != 1 {
		t.Fatal("same track with stable exact local proof did not queue")
	}
	s.loadNativeOverview(context.Background(), <-s.waveJobs, time.Now)
	url := "/engine-media/1/" + before + "/waveform"
	outcome := reader(url)
	var v nativeOverviewV1
	if calls != 1 || outcome.Code != http.StatusOK || outcome.Header().Get("X-EngineX-Media-Generation") != before ||
		json.Unmarshal(outcome.Body.Bytes(), &v) != nil || v.SourceID != "local:1" || v.Kind != "native-overview" || !bytes.Equal(v.Bands, bands) {
		t.Fatal("private owned Net source failed unchanged wire contract")
	}
	diag := httptest.NewRecorder()
	s.publisher(publishAddress).ServeHTTP(diag, localRequest("GET", publishAddress, "/diagnostics", nil))
	if !strings.Contains(diag.Body.String(), "\"networkOwnerMatches\":true") ||
		!strings.Contains(diag.Body.String(), "\"networkMediaRef\":true") ||
		!strings.Contains(diag.Body.String(), "\"networkPathHasPercent\":false") ||
		!strings.Contains(diag.Body.String(), "\"networkPathHasEscape\":false") {
		t.Fatal("private boolean-only readback missing")
	}
	for _, output := range []string{diag.Body.String(), reader("/status").Body.String(), outcome.Body.String()} {
		for _, value := range []string{owner, "private-trk", "MY USB", "net://"} {
			if strings.Contains(output, value) {
				t.Fatal("private source leaked")
			}
		}
	}
	snapshot(remote, netRef, time.Now())
	if reader(url).Code != http.StatusNotFound || strings.Contains(reader("/status").Body.String(), "\"waveform\":true") {
		t.Fatal("previously ready data survived loss of proof on the same generation")
	}
}
