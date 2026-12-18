package nativewave

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
	"io/fs"
	"path/filepath"
	"strings"
	"testing"
)

const localID = "f1234567-89ab-cdef-0123-456789abcdef"
const otherID = "f1234567-89ab-cdef-0123-456789abcdee"

func TestOwnedLinkPathOnlyAcceptsExactLocalAuthorityAndLiteralTrack(t *testing.T) {
	good := "net://{F1234567-89AB-CDEF-0123-456789ABCDEF}/MY USB/Tracks/Лёд & Beat (2026).flac"
	track := LocalTrack{MediaRef: good, OwnNetworkID: localID, DurationMS: 91450}
	parts, ok := mountedTrackParts(track)
	if !ok || strings.Join(parts, "/") != "MY USB/Tracks/Лёд & Beat (2026).flac" {
		t.Fatal("r4 brace/upper-case authority or literal UTF-8 path not accepted")
	}

	for _, authority := range []string{
		"", "other", "f1234567", otherID, localID + ":80", "user@" + localID, "{" + localID,
		"{{" + localID + "}}", "%7b" + localID + "%7d", " " + localID, "00000000-0000-0000-0000-000000000000",
	} {
		check := track
		check.MediaRef = "net://" + authority + "/MY USB/Tracks/sample.flac"
		if Eligible(check) || SameNetworkOwner(check) {
			t.Errorf("invalid or unproved authority accepted: %q", authority)
		}
	}
	for _, path := range []string{
		"", "OnlyVolume", "/a.flac", "(Unknown)/a.flac", "MY USB//a.flac",
		"MY USB/./a.flac", "MY USB/../a.flac", "../Tracks/sample.flac",
		"MY USB/%2E%2E/sample.flac", "MY USB/a%2Fb.flac", "MY USB/file%20a.flac",
		"MY USB/file%252Fa.flac", "MY USB/a.flac?extra=1", "MY USB/a.flac#c", "MY USB/a\\b.flac",
		"MY USB/a\x00.flac", "MY USB/a.ogg/unknown", "MY USB/a.exe",
	} {
		check := track
		check.MediaRef = "net://" + localID + "/" + path
		if Eligible(check) {
			t.Errorf("unsafe, unsupported or nontrack path accepted: %q", path)
		}
	}
	for _, extra := range []LocalTrack{
		{MediaRef: good, OwnNetworkID: "", DurationMS: 91450},
		{MediaRef: good, OwnNetworkID: otherID, DurationMS: 91450},
		{MediaRef: good, TrackURI: "/media/MY USB/Tracks/other.flac", OwnNetworkID: localID, DurationMS: 91450},
		{MediaRef: "streaming://provider/a.flac", OwnNetworkID: localID, DurationMS: 91450},
		{MediaRef: good, OwnNetworkID: localID, DurationMS: 0},
	} {
		if Eligible(extra) {
			t.Error("missing proof, conflicting native URI or unsupported stream accepted")
		}
	}
}

func TestOwnedLinkCatalogReadsExactVolumeTrackingPathOnly(t *testing.T) {
	root := t.TempDir()
	volume := "MY USB"
	music := "exact (mix).flac"
	addAudio(t, root, volume, "Tracks", music)
	addAudio(t, root, "Other USB", "Tracks", music)
	wanted := []byte{9, 201, 6, 200, 4, 2, 1, 5, 211}
	track, wave := packedAnalysis(t, 91.45, 91, wanted)
	otherTrack, otherWave := packedAnalysis(t, 91.45, 91, []byte{19, 1, 6, 24, 4, 20, 116, 5, 11})
	fixtureCatalog(t, root, volume, func(db *sql.DB) {
		insertRow(t, db, 31, "../Tracks/"+music, track, wave)
		insertRow(t, db, 32, "../tracks/"+music, otherTrack, otherWave)
	})
	fixtureCatalog(t, root, "Other USB", func(db *sql.DB) {
		insertRow(t, db, 72, "../Tracks/"+music, otherTrack, otherWave)
	})
	tr := LocalTrack{MediaRef: "net://" + localID + "/" + volume + "/Tracks/" + music, OwnNetworkID: "{" + strings.ToUpper(localID) + "}", DurationMS: 91450}
	base, err := filepath.EvalSymlinks(root)
	if err != nil {
		t.Fatal(err)
	}
	expectedMount := filepath.Join(base, volume)
	exactFile := filepath.Join(base, volume, "Tracks", music)
	exactDB := filepath.Join(base, volume, filepath.FromSlash(catalogPath))
	checks := 0
	verify := func(path string, info fs.FileInfo, leaves ...string) (mountProof, error) {
		checks++
		if path != expectedMount || !info.IsDir() || len(leaves) != 5 || leaves[0] != exactFile ||
			leaves[1] != exactDB || leaves[2] != exactDB+"-wal" || leaves[3] != exactDB+"-shm" || leaves[4] != exactDB+"-journal" {
			t.Error("exact mount, file, catalog and sidecars were not verified")
			return mountProof{}, ErrUnavailable
		}
		return mountProof{id: 44, parent: 9, major: 8, minor: 1}, nil
	}
	got, err := readLocal(context.Background(), root, tr, verify)
	if err != nil || got.TrackID != 31 || !bytes.Equal(got.Bands, wanted) || checks != 2 {
		t.Fatalf("wrong saved catalog/duration or missing volume recheck: got ID %d / checks %d / err %v", got.TrackID, checks, err)
	}
	none := func(path string, info fs.FileInfo, leaves ...string) (mountProof, error) {
		return mountProof{}, ErrUnavailable
	}
	if got, err := readLocal(context.Background(), root, tr, none); !errors.Is(err, ErrUnavailable) || len(got.Bands) != 0 {
		t.Fatal("mounted-volume confirmation was bypassed")
	}
	if got, err := ReadLocal(context.Background(), root, tr); !errors.Is(err, ErrUnavailable) || len(got.Bands) != 0 {
		t.Fatal("a synthetic directory was trusted as an actual device mount")
	}
	prior := checks
	remount := func(path string, info fs.FileInfo, leaves ...string) (mountProof, error) {
		proof, err := verify(path, info, leaves...)
		proof.id += uint32(checks - prior)
		return proof, err
	}
	if got, err := readLocal(context.Background(), root, tr, remount); !errors.Is(err, ErrUnavailable) || len(got.Bands) != 0 {
		t.Fatal("a replaced mount published analysis")
	}
	invalid := tr
	invalid.DurationMS += 251
	if got, err := readLocal(context.Background(), root, invalid, verify); !errors.Is(err, ErrUnavailable) || len(got.Bands) != 0 {
		t.Fatal("mismatched track duration published analysis")
	}
	noGuess := tr
	noGuess.MediaRef = "net://" + localID + "/MY USB (renamed)/Tracks/" + music
	if got, err := readLocal(context.Background(), root, noGuess, nil); !errors.Is(err, ErrUnavailable) || len(got.Bands) != 0 {
		t.Fatal("guessed volume label or scanned another stick")
	}
	rw, err := sql.Open("sqlite", exactDB)
	if err != nil {
		t.Fatal(err)
	}
	insertRow(t, rw, 34, "../Tracks/"+music, nil, nil)
	if err := rw.Close(); err != nil {
		t.Fatal(err)
	}
	if got, err := readLocal(context.Background(), root, tr, verify); !errors.Is(err, ErrUnavailable) || len(got.Bands) != 0 {
		t.Fatal("duplicate exact row exposed a waveform")
	}
}

func TestNetworkPercentFormOnlyClassifiesSpelling(t *testing.T) {
	for _, tc := range []struct {
		ref             string
		percent, escape bool
	}{
		{"net://" + localID + "/MY USB/Music/file mix.mp3", false, false},
		{"net://" + localID + "/MY%20USB/Music/file%20mix.mp3", true, true},
		{"net://" + localID + "/MY USB/Music/100% Next.mp3", true, false},
		{"net://" + localID + "/MY USB/Music/100%2g.mp3", true, false},
		{"net://%2F/USB/Music/100.mp3", false, false},
		{"streaming://provider/Music%20Next.mp3", false, false},
	} {
		a, b := NetworkPercentForm(tc.ref)
		if a != tc.percent || b != tc.escape {
			t.Fatal("wrong private path-form classification")
		}
	}
}
