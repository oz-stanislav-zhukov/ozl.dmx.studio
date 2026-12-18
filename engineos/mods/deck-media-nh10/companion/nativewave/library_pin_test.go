package nativewave

import (
	"bytes"
	"context"
	"database/sql"
	"io/fs"
	"path/filepath"
	"strings"
	"testing"
)

const pinUUID = "f1234567-89ab-cdef-0123-456789abcd12"
const sameUID = "281474976710698" // slot 1 + 42

func pinFixture() LocalTrack {
	return LocalTrack{
		MediaRef: "net://" + localID + "/Published Device/Music/Set One.flac", OwnNetworkID: localID, DurationMS: 91450,
		UniversalID: sameUID, LibraryURI: "file:///media/Bound%20Disk/Music/Set%20One.flac?databaseUuid=" + pinUUID + "&trackId=42%20" + strings.ToUpper(pinUUID) + "&uri=#",
	}
}

func TestVerifiedSameDeckResolverIsNotAVolumeNameGuess(t *testing.T) {
	base := pinFixture()
	parts, ok := mountedTrackParts(base)
	if !ok || strings.Join(parts, "/") != "Bound Disk/Music/Set One.flac" {
		t.Fatal("did not select the exact engine-owned path")
	}
	u, r, p := LibraryPinStatus(base)
	if !u || !r || !p {
		t.Fatal("missing resolver proof")
	}
	for _, uid := range []string{"", "42", "281474976710699", "0281474976710698", "281474976710698.0", "9007199254740992", "9007199254740993", "281474976710656", " 281474976710698", "+281474976710698"} {
		f := base
		f.UniversalID = uid
		if Eligible(f) {
			t.Fatalf("accepted UID %q", uid)
		}
	}
	for _, tc := range [][2]string{
		{"Bound%20Disk", "../Outside"}, {"Bound%20Disk", "Bad%2FDisk"}, {"Set%20One", "Set%5cOne"},
		{"Set%20One", "Set%2520One"}, {"Set%20One", "Set%00One"}, {"Set%20One", "Set%2fOne"},
		{"Set%20One", "Set%20Two"}, {"/media/", "/data/"}, {"file:///media", "file://foreign/media"},
		{"file:///", "https:///"}, {"&trackId=42", "&trackId=43"}, {strings.ToUpper(pinUUID), otherID},
		{"&uri=#", "&uri=#anything"}, {"&uri=#", "&other=1&uri=#"}, {"&uri=#", "&uri=#\nfile:///also"},
		{pinUUID, "{" + pinUUID + "}"}, {"?databaseUuid=", "?databaseUuid=oops&databaseUuid="},
		{"Music/", "../Music/"}, {"/Music/", "//Music/"}, {"Music/", "music/"}} {
		f := base
		f.LibraryURI = strings.Replace(f.LibraryURI, tc[0], tc[1], 1)
		if Eligible(f) {
			t.Errorf("accepted invalid URI change %q", tc)
		}
	}
	for _, fields := range []func(*LocalTrack){
		func(f *LocalTrack) { f.OwnNetworkID = otherID }, func(f *LocalTrack) { f.TrackURI = "/media/also/a.flac" },
		func(f *LocalTrack) { f.MediaRef = "streaming://p/Published Device/Music/Set One.flac" },
		func(f *LocalTrack) { f.MediaRef = "net://" + localID + "/(Unknown)/Music/Set One.flac" },
		func(f *LocalTrack) { f.MediaRef = "net://" + localID + "/Published Device/Music/Set%20One.flac" },
		func(f *LocalTrack) {
			f.MediaRef = "file:///media/Bound%20Disk/Music/Set%20One.flac"
			f.TrackURI = f.MediaRef
		},
	} {
		f := base
		fields(&f)
		if Eligible(f) {
			t.Fatal("accepted remote, conflicting, or ambiguous source")
		}
	}
	f := base
	f.LibraryURI = ""
	parts, ok = mountedTrackParts(f)
	if !ok || parts[0] != "Published Device" {
		t.Fatal("lost exact-literal .2.8 path when resolver absent")
	}
}

func TestCatalogDoesNotReadLookalikeDriveOrWrongLibraryOrWrongTrack(t *testing.T) {
	for _, tc := range []struct {
		label, uuid               string
		id                        int
		duplicate, missing, ready bool
	}{
		{"exact", strings.ToUpper(pinUUID), 42, false, false, true}, {"different library", otherID, 42, false, false, false},
		{"wrong track id", pinUUID, 43, false, false, false}, {"duplicate UUIDs", pinUUID, 42, true, false, false}, {"no library identity", pinUUID, 42, false, true, false},
	} {
		t.Run(tc.label, func(t *testing.T) {
			root := t.TempDir()
			f := pinFixture()
			want := []byte{9, 200, 1, 2, 10, 90, 2, 99, 0}
			tr, w := packedAnalysis(t, 91.45, 91, want)
			for _, drive := range []string{"Bound Disk", "Other Disk", "Published Device"} {
				addAudio(t, root, drive, "Music", "Set One.flac")
				fixtureCatalog(t, root, drive, func(db *sql.DB) {
					if !tc.missing {
						if _, e := db.Exec("CREATE TABLE Information(uuid TEXT);"); e != nil {
							t.Fatal(e)
						}
						if _, e := db.Exec("INSERT INTO Information(uuid) VALUES(?)", tc.uuid); e != nil {
							t.Fatal(e)
						}
						if tc.duplicate {
							if _, e := db.Exec("INSERT INTO Information(uuid) VALUES(?)", tc.uuid); e != nil {
								t.Fatal(e)
							}
						}
					}
					if drive == "Bound Disk" {
						insertRow(t, db, tc.id, "../Music/Set One.flac", tr, w)
					} else {
						insertRow(t, db, 42, "../Music/Set One.flac", nil, nil)
					}
				})
			}
			base, e := filepath.EvalSymlinks(root)
			if e != nil {
				t.Fatal(e)
			}
			calls := 0
			check := func(name string, info fs.FileInfo, leaves ...string) (mountProof, error) {
				calls++
				if name != filepath.Join(base, "Bound Disk") || !info.IsDir() || len(leaves) != 5 || leaves[0] != filepath.Join(name, "Music", "Set One.flac") {
					t.Fatal("queried an unbound mount")
				}
				return mountProof{id: 7, parent: 5, major: 8, minor: 1}, nil
			}
			got, e := readLocal(context.Background(), root, f, check)
			if tc.ready {
				if e != nil || calls != 2 || got.TrackID != 42 || !bytes.Equal(got.Bands, want) {
					t.Fatalf("bound overview: %v", e)
				}
			} else if OutcomeFor(e) != OutcomeLibraryIdentity || len(got.Bands) > 0 {
				t.Fatal("wrong library/id accepted:", e)
			}
		})
	}
}
