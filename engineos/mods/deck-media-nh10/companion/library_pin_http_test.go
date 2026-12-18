package main

import (
	"context"
	"net/http/httptest"
	"ozl.deck-media/nativewave"
	"strings"
	"testing"
	"time"
)

func TestResolverPinIsPrivateAndReplacementRetiresOldLookup(t *testing.T) {
	const owner = "f1234567-89ab-cdef-0123-456789abcd12"
	const lib = "f1234567-89ab-cdef-0123-456789abcd13"
	s := newStore(nil)
	s.readWave = func(context.Context, nativewave.LocalTrack) (nativewave.MatchedOverview, error) {
		return nativewave.MatchedOverview{}, nil
	}
	first := time.Now().Add(-900 * time.Millisecond)
	in := fixtureSample(first, 1, "net://"+owner+"/Secret Volume/Music/first.flac")
	in.Duration = 91450
	in.LocalTrackURI = ""
	in.LocalNetworkID = owner
	in.DeckUniversalID = "281474976710698"
	in.DeckLibraryURI = "file:///media/DeviceSecret/Music/first.flac?databaseUuid=" + lib + "&trackId=42%20" + lib + "&uri=#"
	firstGen := secondSample(t, s, in, first)
	var job waveJob
	select {
	case job = <-s.waveJobs:
	default:
		t.Fatal("bound fixture did not queue")
	}
	q := func(port, path string) string {
		w := httptest.NewRecorder()
		h := s.publisher(port)
		if port == readAddress {
			h = s.reader(port)
		}
		h.ServeHTTP(w, localRequest("GET", port, path, nil))
		return w.Body.String()
	}
	private := q(publishAddress, "/diagnostics")
	public := q(readAddress, "/status")
	if !strings.Contains(private, "\"r4ResolverPinValid\":true") || strings.Contains(public, "r4Resolver") {
		t.Fatal("bad surface separation")
	}
	for _, secret := range []string{owner, lib, "/media/", "DeviceSecret", "Secret Volume", "first.flac", "281474976710698"} {
		if strings.Contains(private, secret) || strings.Contains(public, secret) {
			t.Fatal("private identity escaped")
		}
	}
	next := time.Now()
	in.ObservedAt = next.UnixMilli()
	in.DeckLibraryURI = strings.Replace(in.DeckLibraryURI, "DeviceSecret", "OtherDevice", 1)
	ack, e := s.ingest(in, next)
	if e != nil || ack["generation"] == firstGen || s.decks[0].wave.track == job.track {
		t.Fatal("stale generation retained")
	}
	s.loadNativeOverview(context.Background(), job, time.Now)
	if s.decks[0].wave.attempts != 0 {
		t.Fatal("superseded job ran")
	}
}
