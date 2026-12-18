package nativewave

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func fixtureCatalog(t *testing.T, base, volume string, update func(*sql.DB)) {
	t.Helper()
	p := filepath.Join(base, volume, filepath.FromSlash(catalogPath))
	if err := os.MkdirAll(filepath.Dir(p), 0700); err != nil {
		t.Fatal(err)
	}
	db, err := sql.Open("sqlite", p)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	_, err = db.Exec("CREATE TABLE Track(id INTEGER PRIMARY KEY, path TEXT, title TEXT); CREATE TABLE PerformanceData(trackId INTEGER,trackData BLOB,overviewWaveFormData BLOB);")
	if err != nil {
		t.Fatal(err)
	}
	update(db)
}

func addAudio(t *testing.T, base string, parts ...string) {
	t.Helper()
	p := filepath.Join(base, filepath.Join(parts...))
	if err := os.MkdirAll(filepath.Dir(p), 0700); err != nil {
		t.Fatal(err)
	}
	// Intentionally not a valid audio file: only saved analysis is read.
	if err := os.WriteFile(p, []byte("offline fixture, not audio"), 0600); err != nil {
		t.Fatal(err)
	}
}

func insertRow(t *testing.T, db *sql.DB, id int, relative string, blob, wave []byte) {
	t.Helper()
	if _, err := db.Exec("INSERT INTO Track(id,path,title) VALUES(?,?,?)", id, relative, "same display title"); err != nil {
		t.Fatal(err)
	}
	if blob != nil {
		if _, err := db.Exec("INSERT INTO PerformanceData VALUES(?,?,?)", id, blob, wave); err != nil {
			t.Fatal(err)
		}
	}
}

func TestReadLocalUsesExactlyOneMountedTrackAndSavedOverview(t *testing.T) {
	root := t.TempDir()
	track, wave := packedAnalysis(t, 91.45, 91, []byte{200, 5, 10, 1, 3, 221, 2, 200, 7})
	otherTrack, otherWave := packedAnalysis(t, 91.45, 91, []byte{5, 15, 3, 60, 2, 20, 166, 0, 1})
	addAudio(t, root, "Drive A", "Music", "same name.flac")
	addAudio(t, root, "Drive B", "Music", "same name.flac")
	fixtureCatalog(t, root, "Drive A", func(db *sql.DB) {
		insertRow(t, db, 41, "../Music/same name.flac", track, wave)
		insertRow(t, db, 42, "../music/same name.flac", otherTrack, otherWave)
	})
	fixtureCatalog(t, root, "Drive B", func(db *sql.DB) {
		insertRow(t, db, 90, "../Music/same name.flac", otherTrack, otherWave)
	})
	uri := "file:///media/Drive%20A/Music/same%20name.flac"
	got, err := ReadLocal(context.Background(), root, LocalTrack{MediaRef: uri, TrackURI: uri, DurationMS: 91450})
	if err != nil {
		t.Fatal(err)
	}
	if got.TrackID != 41 || !bytes.Equal(got.Bands, []byte{200, 5, 10, 1, 3, 221, 2, 200, 7}) {
		t.Fatalf("wrong saved track row: ID %d, bands %v", got.TrackID, got.Bands)
	}
	if _, err := ReadLocal(context.Background(), root, LocalTrack{MediaRef: uri, TrackURI: uri, DurationMS: 91701}); err == nil {
		t.Fatal("mismatching current track length was accepted")
	}
	name := filepath.Join(root, "Drive A", filepath.FromSlash(catalogPath))
	db, err := sql.Open("sqlite", readOnlyDSN(name))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err := db.Exec("DELETE FROM Track"); err == nil {
		t.Fatal("read-only connection permitted a write")
	}
}

func TestReadLocalRejectsDuplicatePathEvenIfOnlyOneRowWasAnalyzed(t *testing.T) {
	root := t.TempDir()
	track, wave := packedAnalysis(t, 94, 94, []byte{20, 1, 3, 2, 4, 21})
	addAudio(t, root, "Drive", "Music", "one.mp3")
	addAudio(t, root, "OtherDrive", "Music", "one.mp3")
	fixtureCatalog(t, root, "Drive", func(db *sql.DB) {
		insertRow(t, db, 21, "../Music/one.mp3", track, wave)
		insertRow(t, db, 22, "../Music/one.mp3", nil, nil)
	})
	fixtureCatalog(t, root, "OtherDrive", func(db *sql.DB) {
		insertRow(t, db, 33, "../Music/one.mp3", track, wave)
	})
	uri := "/media/Drive/Music/one.mp3"
	if _, err := ReadLocal(context.Background(), root, LocalTrack{MediaRef: uri, TrackURI: uri, DurationMS: 94000}); !errors.Is(err, ErrUnavailable) {
		t.Fatalf("ambiguous track must not leak a waveform: %v", err)
	}
}

func TestReadLocalDoesNotAskSQLiteToCreateWALSidecars(t *testing.T) {
	root := t.TempDir()
	track, wave := packedAnalysis(t, 94, 94, []byte{20, 1, 3, 2, 4, 21})
	addAudio(t, root, "Drive", "Music", "one.mp3")
	fixtureCatalog(t, root, "Drive", func(db *sql.DB) {
		if _, err := db.Exec("PRAGMA journal_mode=WAL"); err != nil {
			t.Fatal(err)
		}
		insertRow(t, db, 21, "../Music/one.mp3", track, wave)
	})
	uri := "/media/Drive/Music/one.mp3"
	name := filepath.Join(root, "Drive", filepath.FromSlash(catalogPath))
	for _, suffix := range []string{"-wal", "-shm"} {
		if _, err := os.Lstat(name + suffix); !errors.Is(err, os.ErrNotExist) {
			t.Fatalf("inactive WAL fixture unexpectedly has %s: %v", suffix, err)
		}
	}
	if _, err := ReadLocal(context.Background(), root, LocalTrack{MediaRef: uri, TrackURI: uri, DurationMS: 94000}); !errors.Is(err, ErrUnavailable) {
		t.Fatalf("missing WAL pair must not be self-created: %v", err)
	}
	for _, suffix := range []string{"-wal", "-shm"} {
		if _, err := os.Lstat(name + suffix); !errors.Is(err, os.ErrNotExist) {
			t.Fatalf("read created %s: %v", suffix, err)
		}
	}
}

func TestReadLocalRejectsSymlinkAndUnprovenSources(t *testing.T) {
	root := t.TempDir()
	for _, sample := range []LocalTrack{
		{MediaRef: "/media/Drive/music.mp3", TrackURI: "/media/Other/music.mp3", DurationMS: 1234},
		{MediaRef: "/mnt/Drive/music.mp3", TrackURI: "/mnt/Drive/music.mp3", DurationMS: 1234},
		{MediaRef: "net://unknown/Drive/music.mp3", TrackURI: "net://unknown/Drive/music.mp3", DurationMS: 1234},
		{MediaRef: "file://other/media/Drive/music.mp3", TrackURI: "file://other/media/Drive/music.mp3", DurationMS: 1234},
		{MediaRef: "file:///media/Drive/sneaky%2Fa.mp3", TrackURI: "file:///media/Drive/sneaky%2Fa.mp3", DurationMS: 1234},
		{MediaRef: "/media/Drive/../Other/music.mp3", TrackURI: "/media/Drive/../Other/music.mp3", DurationMS: 1234},
		{MediaRef: "/media/Drive/music.mp3", TrackURI: "/media/Drive/music.mp3", DurationMS: 0},
	} {
		if _, ok := mountedTrackParts(sample); ok {
			t.Fatalf("unproven source accepted: %q", sample.TrackURI)
		}
	}
	external := t.TempDir()
	addAudio(t, external, "Music", "one.mp3")
	if err := os.Symlink(external, filepath.Join(root, "Drive")); err != nil {
		t.Skip("process cannot create symlinks")
	}
	uri := "/media/Drive/Music/one.mp3"
	if _, err := ReadLocal(context.Background(), root, LocalTrack{MediaRef: uri, TrackURI: uri, DurationMS: 5000}); !errors.Is(err, ErrUnavailable) {
		t.Fatalf("symlink mount not rejected: %v", err)
	}
}
