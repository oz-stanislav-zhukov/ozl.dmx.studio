package main

import (
	"bytes"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func testCover(t *testing.T, pixel color.Color) []byte {
	t.Helper()
	img := image.NewNRGBA(image.Rect(0, 0, 5, 3))
	for y := 0; y < 3; y++ {
		for x := 0; x < 5; x++ {
			img.Set(x, y, pixel)
		}
	}
	var b bytes.Buffer
	if err := png.Encode(&b, img); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

func fixtureSample(now time.Time, deck int, ref string) sample {
	return sample{Version: 1, Deck: deck, State: "loaded", ObservedAt: now.UnixMilli(), Title: "Verified fixture title", Artist: "Fixture artist", Key: "5A", MediaRef: ref, LocalTrackURI: ref}
}

func secondSample(t *testing.T, s *store, v sample, now time.Time) string {
	t.Helper()
	out, err := s.ingest(v, now)
	if err != nil {
		t.Fatal(err)
	}
	rev, _ := out["generation"].(string)
	if rev == "" {
		t.Fatal("missing generation")
	}
	v.ObservedAt = now.Add(800 * time.Millisecond).UnixMilli()
	out, err = s.ingest(v, now.Add(800*time.Millisecond))
	if err != nil || out["generation"] != rev {
		t.Fatalf("wrong stable generation: %v %v", out, err)
	}
	return rev
}

func TestCurrentCoverLifecycle(t *testing.T) {
	pngData := testCover(t, color.RGBA{23, 93, 111, 255})
	var opened string
	s := newStore(func(ref string) []byte { opened = ref; return pngData })
	t0 := time.Now()
	v := fixtureSample(t0, 1, "file:///media/usb/one.mp3")
	rec, err := s.ingest(v, t0)
	if err != nil {
		t.Fatal(err)
	}
	rev := rec["generation"].(string)
	select {
	case <-s.jobs:
		t.Fatal("first unstable sample started a cover job")
	default:
	}
	v.ObservedAt = t0.Add(800 * time.Millisecond).UnixMilli()
	_, err = s.ingest(v, t0.Add(800*time.Millisecond))
	if err != nil {
		t.Fatal(err)
	}
	job := <-s.jobs
	s.load(job, func() time.Time { return t0.Add(time.Second) })
	if !bytes.Equal(s.image(1, rev, t0.Add(time.Second)), pngData) ||
		s.image(2, rev, t0.Add(time.Second)) != nil || opened != v.LocalTrackURI {
		t.Fatal("wrong cover path, generation, or deck")
	}

	status := s.status(t0.Add(time.Second))
	if len(status) != 1 || !status[0].Artwork || status[0].SourceID != "local:1" || status[0].AgeMS != 200 || status[0].Key != "5A" {
		t.Fatal(status)
	}
	wire, _ := json.Marshal(status)
	if bytes.Contains(wire, []byte("file:")) || bytes.Contains(wire, []byte("capturePath")) {
		t.Fatal("private state in public status")
	}
	if len(s.status(t0.Add(4*time.Second))) != 0 || s.image(1, rev, t0.Add(4*time.Second)) != nil {
		t.Fatal("expired media still exposed")
	}
	v.State, v.ObservedAt = "loading", t0.Add(2*time.Second).UnixMilli()
	if _, err = s.ingest(v, t0.Add(2*time.Second)); err != nil {
		t.Fatal(err)
	}
	if s.image(1, rev, t0.Add(2*time.Second)) != nil || len(s.status(t0.Add(2*time.Second))) != 0 {
		t.Fatal("previous media survived a transition")
	}
}

func TestLateCoverDiscardedAfterSwitchAndNoTitleMatching(t *testing.T) {
	art := testCover(t, color.White)
	started := make(chan string, 1)
	release := make(chan struct{})
	s := newStore(func(ref string) []byte { started <- ref; <-release; return art })
	t0 := time.Now()
	first := fixtureSample(t0, 1, "file:///media/usb/one.mp3")
	old := secondSample(t, s, first, t0)
	job := <-s.jobs
	done := make(chan struct{})
	go func() { defer close(done); s.load(job, func() time.Time { return t0.Add(1250 * time.Millisecond) }) }()
	if got := <-started; got != first.MediaRef {
		close(release)
		t.Fatalf("wrong identity opened %q", got)
	}
	second := fixtureSample(t0.Add(1100*time.Millisecond), 1, "file:///media/usb/two.mp3")
	// Both tracks use the same title. A second private path must still rotate the generation.
	response, err := s.ingest(second, t0.Add(1100*time.Millisecond))
	close(release)
	<-done
	if err != nil || response["generation"] == old {
		t.Fatalf("track identity did not rotate %v %v", response, err)
	}
	if s.image(1, old, t0.Add(2*time.Second)) != nil ||
		s.image(1, response["generation"].(string), t0.Add(2*time.Second)) != nil {
		t.Fatal("late old art leaked across tracks")
	}
}

func TestInvalidOrMismatchedTrackURIKeepsRealMetadataButNoArt(t *testing.T) {
	var loads int
	s := newStore(func(string) []byte { loads++; return []byte{1} })
	t0 := time.Now()
	for i, ref := range []string{"file:///media/usb/different.mp3", "file:///outside/real.mp3", "https://other.invalid/art.mp3",
		"file:///media/usb/../../other.wav", "file:///media/usb/folder", ""} {
		stamp := t0.Add(time.Duration(i) * 4 * time.Second)
		v := fixtureSample(stamp, 1, "file:///media/usb/actual.mp3")
		v.LocalTrackURI = ref
		rev := secondSample(t, s, v, stamp)
		select {
		case <-s.jobs:
			t.Fatalf("a job was created for nonmatching input %q", ref)
		default:
		}
		st := s.status(stamp.Add(time.Second))
		if len(st) != 1 || st[0].Title != v.Title || st[0].Artwork || s.image(1, rev, stamp.Add(time.Second)) != nil {
			t.Fatal(st)
		}
	}
	if loads != 0 {
		t.Fatal("nonmatching path was read")
	}
}

func localRequest(method, authority, target string, body *strings.Reader) *http.Request {
	if body == nil {
		body = strings.NewReader("")
	}
	r := httptest.NewRequest(method, "http://"+authority+target, body)
	r.RemoteAddr = "127.0.0.1:59433"
	return r
}

func TestSeparateReaderAndPublisher(t *testing.T) {
	s := newStore(nil)
	now := time.Now()
	body, _ := json.Marshal(fixtureSample(now, 1, "file:///media/usb/only.mp3"))
	r := localRequest("POST", publishAddress, "/snapshot", strings.NewReader(string(body)))
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("Origin", "null")
	w := httptest.NewRecorder()
	s.publisher(publishAddress).ServeHTTP(w, r)
	if w.Code != 200 || !strings.Contains(w.Body.String(), "generation") || strings.Contains(w.Body.String(), "/media/") {
		t.Fatal(w.Code, w.Body.String())
	}
	w = httptest.NewRecorder()
	s.reader(readAddress).ServeHTTP(w, localRequest("GET", readAddress, "/status", nil))
	if w.Code != 200 || !strings.Contains(w.Body.String(), "Verified fixture title") ||
		strings.Contains(w.Body.String(), "/media/") || w.Header().Get("Content-Length") == "" {
		t.Fatal(w.Code, w.Body.String())
	}
	for _, c := range []struct {
		method, host, path, origin, peer string
		code                             int
	}{
		{"POST", readAddress, "/snapshot", "", "127.0.0.1:5600", 405},
		{"GET", readAddress, "/engine-media/1/not-a-generation/artwork", "", "127.0.0.1:5600", 404},
		{"GET", readAddress, "/diagnostics", "", "127.0.0.1:5600", 404},
		{"GET", readAddress, "/status?any=x", "", "127.0.0.1:5600", 403},
		{"GET", "other.invalid", "/status", "", "127.0.0.1:5600", 403},
		{"GET", readAddress, "/status", "https://other.invalid", "127.0.0.1:5600", 403},
		{"GET", readAddress, "/status", "", "192.0.2.3:5600", 403},
	} {
		w := httptest.NewRecorder()
		r := localRequest(c.method, c.host, c.path, nil)
		r.RemoteAddr = c.peer
		if c.origin != "" {
			r.Header.Set("Origin", c.origin)
		}
		s.reader(readAddress).ServeHTTP(w, r)
		if w.Code != c.code {
			t.Fatalf("%v got %d", c, w.Code)
		}
	}
}
