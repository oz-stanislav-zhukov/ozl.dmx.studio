package nativewave

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
	"io/fs"
	"testing"
)

// Owner case: Engine refers to an unlabeled SD card by its own label while
// Linux mounted it as /media/<UUID>.
func TestRenamedVolumeUsesOnlyTheUniqueProvenMount(t *testing.T) {
	music := "Eva (Kavkaz remix).mp3"
	wanted := []byte{9, 201, 6, 200, 4, 2, 1, 5, 211}
	track, wave := packedAnalysis(t, 91.45, 91, wanted)
	tr := LocalTrack{MediaRef: "net://" + localID + "/SD Card/Music/" + music, OwnNetworkID: localID, DurationMS: 91450}
	mounted := func(string, fs.FileInfo, ...string) (mountProof, error) {
		return mountProof{id: 7, parent: 1, major: 179, minor: 97}, nil
	}

	root := t.TempDir()
	addAudio(t, root, "FCC3-102D", "Music", music)
	fixtureCatalog(t, root, "FCC3-102D", func(db *sql.DB) { insertRow(t, db, 5, "../Music/"+music, track, wave) })
	// Internal storage has a catalog but not this file: not a candidate.
	fixtureCatalog(t, root, "az01-internal", func(db *sql.DB) {})
	got, err := readLocal(context.Background(), root, tr, mounted)
	if err != nil || got.TrackID != 5 || !bytes.Equal(got.Bands, wanted) {
		t.Fatalf("renamed SD card not resolved: id %d err %v", got.TrackID, err)
	}

	// Not a real mount: refused.
	notMounted := func(string, fs.FileInfo, ...string) (mountProof, error) { return mountProof{}, ErrUnavailable }
	if _, err := readLocal(context.Background(), root, tr, notMounted); !errors.Is(err, ErrUnavailable) {
		t.Fatal("unmounted directory was trusted")
	}
	// Wrong duration: still refused after resolving the mount.
	bad := tr
	bad.DurationMS += 251
	if _, err := readLocal(context.Background(), root, bad, mounted); !errors.Is(err, ErrUnavailable) {
		t.Fatal("duration check bypassed")
	}

	// Two drives holding the same path and a catalog: ambiguous, refused.
	addAudio(t, root, "USB2", "Music", music)
	fixtureCatalog(t, root, "USB2", func(db *sql.DB) { insertRow(t, db, 9, "../Music/"+music, track, wave) })
	if got, err := readLocal(context.Background(), root, tr, mounted); !errors.Is(err, ErrUnavailable) || len(got.Bands) != 0 {
		t.Fatal("ambiguous drives produced a waveform")
	}
}

// A drive with the file but without an Engine catalog is not a candidate.
func TestRenamedVolumeNeedsCatalogOnTheSameDrive(t *testing.T) {
	root := t.TempDir()
	addAudio(t, root, "FCC3-102D", "Music", "a.mp3")
	tr := LocalTrack{MediaRef: "net://" + localID + "/SD Card/Music/a.mp3", OwnNetworkID: localID, DurationMS: 91450}
	mounted := func(string, fs.FileInfo, ...string) (mountProof, error) { return mountProof{id: 7}, nil }
	if _, err := readLocal(context.Background(), root, tr, mounted); !errors.Is(err, ErrUnavailable) {
		t.Fatal("drive without catalog was used")
	}
}
