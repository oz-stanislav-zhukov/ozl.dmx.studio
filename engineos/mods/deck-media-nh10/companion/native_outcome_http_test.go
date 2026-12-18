package main

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"ozl.deck-media/nativewave"
)

func TestNativeOutcomeIsRedactedPrivateAndCurrent(t *testing.T) {
	s := newStore(nil)
	const secret = "DO-NOT-EXPORT /private/file or identity"
	s.readWave = func(context.Context, nativewave.LocalTrack) (nativewave.MatchedOverview, error) {
		return nativewave.MatchedOverview{}, errors.New(secret)
	}
	first := time.Now().Add(-900 * time.Millisecond)
	in := fixtureSample(first, 1, "/media/Private USB/First.flac")
	in.LocalTrackURI, in.Duration, in.Title = in.MediaRef, 91450, "private title"
	_ = secondSample(t, s, in, first)
	job := <-s.waveJobs
	s.loadNativeOverview(context.Background(), job, time.Now)
	diag := func(handler http.Handler, address, endpoint string) (int, string) {
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, localRequest("GET", address, endpoint, nil))
		return w.Code, w.Body.String()
	}
	code, body := diag(s.publisher(publishAddress), publishAddress, "/diagnostics")
	if code != 200 || !strings.Contains(body, "\"nativeOverviewOutcome\":\"unavailable\"") ||
		!strings.Contains(body, "\"nativeOverviewAttempts\":1") || strings.Contains(body, secret) ||
		strings.Contains(body, "private title") || strings.Contains(body, "Private USB") || strings.Contains(body, job.generation) {
		t.Fatal("private outcome absent or leaked sensitive IDs, paths, or provider errors")
	}
	code, body = diag(s.reader(readAddress), readAddress, "/status")
	if code != 200 || strings.Contains(body, "nativeOverviewOutcome") || strings.Contains(body, secret) ||
		strings.Contains(body, "Private USB") {
		t.Fatal("public status leaked private lookup information")
	}
	code, _ = diag(s.reader(readAddress), readAddress, "/diagnostics")
	if code != 404 {
		t.Fatal("private diagnostics reachable through the existing reader tunnel")
	}

	in.MediaRef, in.LocalTrackURI = "/media/Private USB/Second.flac", "/media/Private USB/Second.flac"
	now := time.Now()
	in.ObservedAt = now.UnixMilli()
	if _, err := s.ingest(in, now); err != nil {
		t.Fatal(err)
	}
	_, body = diag(s.publisher(publishAddress), publishAddress, "/diagnostics")
	if !strings.Contains(body, "\"nativeOverviewAttempts\":0") || strings.Contains(body, "\"unavailable\"") {
		t.Fatal("old diagnostic result leaked into a new track generation")
	}
}
