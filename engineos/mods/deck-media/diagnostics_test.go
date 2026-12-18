package main

import (
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestPrivateArtworkDiagnostics(t *testing.T) {
	s := newStore(func(string) []byte { return nil })
	now := time.Now()
	in := fixtureSample(now, 2, "file:///media/usb/private-track.mp3")
	rev := secondSample(t, s, in, now)
	d := s.diagnostics(now.Add(time.Second))
	if len(d) != 1 || d[0]["deck"] != 2 || d[0]["localArtworkEligible"] != true || d[0]["attempted"] != false {
		t.Fatal(d)
	}
	job := <-s.jobs
	if job.generation != rev {
		t.Fatal("wrong queued generation")
	}
	s.load(job, func() time.Time { return now.Add(time.Second) })
	finished := s.diagnostics(now.Add(time.Second))
	if finished[0]["attempted"] != true || finished[0]["artworkReady"] != false {
		t.Fatal(finished)
	}
	raw, _ := json.Marshal(finished)
	if strings.Contains(string(raw), in.Title) || strings.Contains(string(raw), "/media") {
		t.Fatal("diagnostics exposed track title or exact path")
	}
	w := httptest.NewRecorder()
	s.reader(readAddress).ServeHTTP(w, localRequest("GET", readAddress, "/diagnostics", nil))
	if w.Code != 404 {
		t.Fatal("diagnostics exposed on forwarded reader", w.Code)
	}
}
