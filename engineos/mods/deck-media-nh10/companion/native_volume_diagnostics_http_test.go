package main

import (
	"context"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"ozl.deck-media/nativewave"
)

func TestNativeVolumeProofOnlyForCurrentFailedDeckOnPrivatePort(t *testing.T) {
	s := newStore(nil)
	root := t.TempDir()
	s.readWave = func(ctx context.Context, track nativewave.LocalTrack) (nativewave.MatchedOverview, error) {
		return nativewave.ReadLocal(ctx, root, track)
	}
	first := time.Now().Add(-900 * time.Millisecond)
	const id = "f1234567-89ab-cdef-0123-456789abcdef"
	in := fixtureSample(first, 1, "net://"+id+"/Private Volume (USB 2)/Music/Private Song.flac")
	in.LocalTrackURI = ""
	in.LocalNetworkID = id
	in.Duration = 91450
	_ = secondSample(t, s, in, first)
	job := <-s.waveJobs
	s.loadNativeOverview(context.Background(), job, time.Now)
	read := func(port, name string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		h := s.publisher(port)
		if port == readAddress {
			h = s.reader(port)
		}
		h.ServeHTTP(w, localRequest("GET", port, name, nil))
		return w
	}
	result := read(publishAddress, "/diagnostics")
	b := result.Body.String()
	if result.Code != 200 || !strings.Contains(b, "\"literal\":\"missing\"") ||
		!strings.Contains(b, "\"tokenLooksUSBSuffix\":true") || !strings.Contains(b, "\"nativeOverviewOutcome\":\"volume_not_found_or_unsafe\"") ||
		strings.Contains(b, id) || strings.Contains(b, job.generation) || strings.Contains(b, "Private Volume") ||
		strings.Contains(b, "Private Song") || strings.Contains(b, "/media") {
		t.Fatal("private volume metadata absent or leaked sensitive fields")
	}
	if read(readAddress, "/diagnostics").Code != 404 ||
		strings.Contains(read(readAddress, "/status").Body.String(), "nativeVolumeProof") ||
		read(readAddress, "/engine-media/1/"+job.generation+"/waveform").Code != 404 {
		t.Fatal("diagnostic hypothesis escaped onto read/update surface")
	}
	now := time.Now()
	in.ObservedAt = now.UnixMilli()
	in.MediaRef = "net://" + id + "/Different Private Volume/Music/Next.flac"
	if _, err := s.ingest(in, now); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(read(publishAddress, "/diagnostics").Body.String(), "nativeVolumeProof") {
		t.Fatal("old volume diagnosis leaked to a new track generation")
	}
}
