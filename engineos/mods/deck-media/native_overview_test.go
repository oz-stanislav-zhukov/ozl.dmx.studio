package main

import (
	"bytes"
	"compress/zlib"
	"context"
	"database/sql"
	"encoding/binary"
	"encoding/json"
	"math"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"ozl.deck-media/nativewave"
)

func testNativePack(t *testing.T, raw []byte) []byte {
	t.Helper()
	var out bytes.Buffer
	if err := binary.Write(&out, binary.BigEndian, uint32(len(raw))); err != nil {
		t.Fatal(err)
	}
	w := zlib.NewWriter(&out)
	if _, err := w.Write(raw); err != nil {
		t.Fatal(err)
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}
	return out.Bytes()
}

func TestNativeOverviewFromRealCatalogToCurrentHTTPGeneration(t *testing.T) {
	const durationMS = 1440950.0
	const sampleRate = 48000.0
	const bins = 1024
	const volume = "Owned fixture volume"
	root := t.TempDir()
	media := filepath.Join(root, volume, "Music")
	library := filepath.Join(root, volume, "Engine Library", "Database2")
	for _, folder := range []string{media, library} {
		if err := os.MkdirAll(folder, 0700); err != nil {
			t.Fatal(err)
		}
	}
	for _, name := range []string{"same-a.flac", "same-b.flac"} {
		if err := os.WriteFile(filepath.Join(media, name), []byte("not an audio stream"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	db, err := sql.Open("sqlite", filepath.Join(library, "m.db"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec("CREATE TABLE Track(id INTEGER PRIMARY KEY, path TEXT); CREATE TABLE PerformanceData(trackId INTEGER,trackData BLOB,overviewWaveFormData BLOB);"); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	track := make([]byte, 68)
	binary.BigEndian.PutUint64(track, math.Float64bits(sampleRate))
	binary.BigEndian.PutUint64(track[8:], uint64(durationMS*sampleRate/1000))
	bandHeader := make([]byte, 24)
	binary.BigEndian.PutUint64(bandHeader, bins)
	binary.BigEndian.PutUint64(bandHeader[8:], bins)
	binary.BigEndian.PutUint64(bandHeader[16:], math.Float64bits(sampleRate*1440/bins))
	data := make([][]byte, 2)
	for i, name := range []string{"same-a.flac", "same-b.flac"} {
		id := 41 + i
		if _, err := db.Exec("INSERT INTO Track VALUES(?,?)", id, "../Music/"+name); err != nil {
			t.Fatal(err)
		}
		bandBytes := make([]byte, bins*3)
		for bin := 0; bin < bins; bin++ {
			bandBytes[3*bin+(bin+i)%3] = byte((bin % 160) + 80)
		}
		blob := append(bytes.Clone(bandHeader), bandBytes...)
		blob = append(blob, []byte{252, 253, 254}...)
		if _, err := db.Exec("INSERT INTO PerformanceData VALUES(?,?,?)", id, testNativePack(t, track), testNativePack(t, blob)); err != nil {
			t.Fatal(err)
		}
		data[i] = bandBytes
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	s := newStore(nil)
	s.readWave = func(ctx context.Context, track nativewave.LocalTrack) (nativewave.MatchedOverview, error) {
		return nativewave.ReadLocal(ctx, root, track)
	}
	first := time.Now().Add(-900 * time.Millisecond)
	ingest := func(deck int, song string, now time.Time) string {
		t.Helper()
		uri := "/media/" + volume + "/Music/" + song
		result, err := s.ingest(sample{
			Version: 1, Deck: deck, State: "loaded", ObservedAt: now.UnixMilli(), Title: "Same visible title",
			MediaRef: uri, LocalTrackURI: uri, Duration: durationMS,
		}, now)
		if err != nil {
			t.Fatal(err)
		}
		return result["generation"].(string)
	}
	a := ingest(1, "same-a.flac", first)
	b := ingest(2, "same-b.flac", first)
	ingest(1, "same-a.flac", first.Add(650*time.Millisecond))
	ingest(2, "same-b.flac", first.Add(650*time.Millisecond))
	for range 2 {
		select {
		case job := <-s.waveJobs:
			s.loadNativeOverview(context.Background(), job, time.Now)
		default:
			t.Fatal("exact fresh deck did not queue analysis")
		}
	}

	read := func(path string) *httptest.ResponseRecorder {
		t.Helper()
		req := httptest.NewRequest(http.MethodGet, "http://"+readAddress+path, nil)
		req.RemoteAddr = "127.0.0.1:32109"
		w := httptest.NewRecorder()
		s.reader(readAddress).ServeHTTP(w, req)
		return w
	}
	privateDiag := httptest.NewRecorder()
	s.publisher(publishAddress).ServeHTTP(privateDiag, localRequest("GET", publishAddress, "/diagnostics", nil))
	raw := privateDiag.Body.String()
	for _, key := range []string{"localOverviewIdentity", "nativeOverviewAttempted", "nativeOverviewReady"} {
		if privateDiag.Code != http.StatusOK || strings.Count(raw, "\""+key+"\":true") != 2 {
			t.Fatalf("device-only boolean %s missing", key)
		}
	}
	if strings.Contains(raw, "same-a.flac") || strings.Contains(raw, volume) || read("/diagnostics").Code != 404 {
		t.Fatal("private diagnostics exposed ref or made available on reader port")
	}
	status := read("/status")
	if status.Code != 200 || strings.Count(status.Body.String(), "\"waveform\":true") != 2 ||
		strings.Contains(status.Body.String(), "same-a.flac") || strings.Contains(status.Body.String(), "TrackID") {
		t.Fatalf("private path leaked or live asset not advertised: %d", status.Code)
	}
	expected := []struct {
		path       string
		generation string
		bands      []byte
	}{
		{"/engine-media/1/" + a + "/waveform", a, data[0]},
		{"/engine-media/2/" + b + "/waveform", b, data[1]},
	}
	for i, item := range expected {
		w := read(item.path)
		var wave nativeOverviewV1
		if err := json.Unmarshal(w.Body.Bytes(), &wave); err != nil {
			t.Fatal(err)
		}
		if w.Code != 200 || w.Header().Get("Content-Type") != "application/json" ||
			w.Header().Get("X-EngineX-Media-Generation") != item.generation ||
			wave.Deck != i+1 || wave.Kind != "native-overview" || wave.DurationMS != durationMS ||
			wave.CoverageMS != 1440000 || math.Abs(wave.BinsPerSecond-1024.0/1440) > 1e-12 ||
			!bytes.Equal(wave.Bands, item.bands) {
			t.Fatalf("wrong measured waveform for deck %d", i+1)
		}
	}
	a2 := ingest(1, "same-b.flac", time.Now())
	if a == a2 || read(expected[0].path).Code != 404 || read(expected[1].path).Code != 200 ||
		read("/engine-media/1/"+a2+"/waveform").Code != 404 {
		t.Fatal("track switch did not invalidate only the changed generation")
	}
}

func TestLateOverviewCannotAttachToNextTrackWithSameTitle(t *testing.T) {
	s := newStore(nil)
	loaded, release, done := make(chan struct{}), make(chan struct{}), make(chan struct{})
	s.readWave = func(ctx context.Context, track nativewave.LocalTrack) (nativewave.MatchedOverview, error) {
		close(loaded)
		<-release
		return nativewave.MatchedOverview{TrackID: 7, Overview: nativewave.Overview{
			SampleRate: 48000, TrackSamples: 480000, SamplesPerBin: 240000, Bands: []byte{40, 1, 2, 7, 8, 180},
		}}, nil
	}
	sampleAt := func(name string, now time.Time) string {
		t.Helper()
		uri := "/media/Owned volume/" + name
		v, err := s.ingest(sample{
			Version: 1, Deck: 1, State: "loaded", ObservedAt: now.UnixMilli(), Title: "same visible title",
			MediaRef: uri, LocalTrackURI: uri, Duration: 10000,
		}, now)
		if err != nil {
			t.Fatal(err)
		}
		return v["generation"].(string)
	}
	first := time.Now().Add(-900 * time.Millisecond)
	before := sampleAt("first.flac", first)
	sampleAt("first.flac", first.Add(650*time.Millisecond))
	var job waveJob
	select {
	case job = <-s.waveJobs:
	default:
		t.Fatal("first exact track never queued")
	}
	go func() {
		defer close(done)
		s.loadNativeOverview(context.Background(), job, time.Now)
	}()
	released := false
	defer func() {
		if !released {
			close(release)
		}
		<-done
	}()
	select {
	case <-loaded:
	case <-time.After(time.Second):
		t.Fatal("read didn't start")
	}
	after := sampleAt("second.flac", time.Now())
	if after == before {
		t.Fatal("title collision reused a track generation")
	}
	// Let the old worker return before checking both generations.
	released = true
	close(release)
	<-done
	if old, newer := s.nativeOverviewAsset(1, before, time.Now()), s.nativeOverviewAsset(1, after, time.Now()); len(old) != 0 || len(newer) != 0 {
		t.Fatal("a stale response was attached to an unloaded or new generation")
	}
}
