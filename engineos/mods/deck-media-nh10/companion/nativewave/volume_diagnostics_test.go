package nativewave

import (
	"context"
	"database/sql"
	"encoding/json"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestVolumeMetadataReportsOnlyKernelMatchesNotNames(t *testing.T) {
	const sample = "" +
		"19 12 0:3 / /media rw - tmpfs tmpfs rw\n" +
		"21 19 8:1 / /media/Owner\\040Ref rw - exfat /dev/sda1 rw\n" +
		"22 19 8:1 / /media/owner\\040ref rw - exfat /dev/sda1 rw\n" +
		"23 19 8:3 / /media/Owner\\040Ref1 rw - exfat /dev/sdb1 rw\n" +
		"24 21 8:1 /tracks /media/Owner\\040Ref/Tracks rw - exfat /dev/sda1 rw\n" +
		"25 19 8:1 /subtree /media/OWNER\\040REF rw - exfat /dev/sda1 rw\n" +
		"26 19 0:17 / /media/Network rw - nfs private.example:/library rw\n" +
		"27 19 0:17 / /media/OWNER\\040REF rw - tmpfs tmpfs rw\n" +
		"28 19 8:1 / /media/private\\039bad rw - exfat /dev/sda1 rw\n" +
		"29 19 8:1 / /mnt/Other rw - exfat /dev/sda1 rw\n"
	got := VolumeDetails{Literal: "missing", TokenClass: "plain"}
	summarizeVolumeMounts(&got, strings.NewReader(sample), "/media", "Owner Ref", "", "", blockID{8, 1}, true)
	if !got.MountInfoComplete || got.DirectMounts != 6 || got.ExactMounts != 1 ||
		got.ExactBlockRoots != 1 || got.CaseOnlyBlockRoots != 1 || got.NumericSuffixRoots != 1 ||
		!got.UUIDDiskKnown || got.UUIDDiskBlockRoots != 2 {
		t.Fatalf("wrong mount metadata projection: %+v", got)
	}
	blob, err := json.Marshal(got)
	if err != nil || strings.Contains(string(blob), "Owner") || strings.Contains(string(blob), "deviceMajor") ||
		strings.Contains(string(blob), "private.example") || strings.Contains(string(blob), "/dev/") {
		t.Fatal("volume details exposed a mount label or identifier")
	}
	got = VolumeDetails{}
	summarizeVolumeMounts(&got, strings.NewReader(sample), "/media", "Owner Ref (USB 2)", "Owner Ref", "Owner Ref1", blockID{}, false)
	if got.USBBaseBlockRoots != 1 || got.MediaSubBlockRoots != 1 || got.ExactMounts != 0 {
		t.Fatalf("secondary lexical hints incorrectly classified: %+v", got)
	}
	got = VolumeDetails{}
	summarizeVolumeMounts(&got, strings.NewReader(sample+strings.Repeat("9\n", maxMountInfo/2)), "/media", "Owner Ref", "", "", blockID{8, 1}, true)
	if got.MountInfoComplete || got.ExactMounts != 0 || got.UUIDDiskKnown {
		t.Fatal("partial over-budget mount metadata was exposed")
	}
}

func TestDiagnosticSpellingCannotBecomeVolumeAcceptance(t *testing.T) {
	for _, pair := range [][2]string{
		{"Owned (USB 2)", "Owned"}, {"Owned1", ""}, {"Owned (USB 10)", "Owned"},
		{"(USB 1)", ""}, {"Owned (USB 12 plus)", ""}, {"Owned (USB 0)", ""},
		{"Owned (SD)", ""}, {"Owned (USB 01)", ""}, {"Owned (USB 18) extra", ""},
	} {
		if usbDecorationBase(pair[0]) != pair[1] {
			t.Fatal("misclassified strict diagnostic spelling")
		}
	}
	if tag, shape := volumeUUIDShape("{F1234567-89AB-CDEF-0123-456789ABCDEF}"); tag != localID || shape != "uuid" {
		t.Fatal("canonical UUID diagnosis omitted")
	}
	if tag, shape := volumeUUIDShape("a41e-00cc"); tag != "A41E-00CC" || shape != "fat_serial_shape" {
		t.Fatal("FAT serial diagnosis omitted")
	}
	for _, invalid := range []string{
		"0000-0000", "..", "abcd:0112", "a91x-ffff", "%41BC-1111", "foo/{" + localID + "}",
		"00000000-0000-0000-0000-000000000000", "foo@abc1-00ff", "A41E-00CC/other",
	} {
		if tag, _ := volumeUUIDShape(invalid); tag != "" {
			t.Fatal("not a canonical metadata namespace token")
		}
	}
	if asciiCaseEqual("ÄBC", "äbc") || !asciiCaseEqual("ÄBC", "Äbc") {
		t.Fatal("ASCII-only diagnostics unexpectedly used Unicode folding")
	}

	base := t.TempDir()
	addAudio(t, base, "Owned", "Music", "Exact.flac")
	track, wave := packedAnalysis(t, 91.45, 91, []byte{9, 201, 6, 200, 4, 2})
	fixtureCatalog(t, base, "Owned", func(db *sql.DB) {
		insertRow(t, db, 41, "../Music/Exact.flac", track, wave)
	})
	const ref = "net://" + localID + "/Owned (USB 2)/Music/Exact.flac"
	// 0.2.11: the one drive holding this exact file and catalog is offered
	// to the mount proof (volume_fallback.go); when that proof fails the
	// result stays a plain volume failure with no amplitudes.
	got, err := readLocal(context.Background(), base, LocalTrack{MediaRef: ref, OwnNetworkID: localID, DurationMS: 91450}, func(string, fs.FileInfo, ...string) (mountProof, error) {
		return mountProof{}, ErrUnavailable
	})
	requireOutcome(t, err, OutcomeVolume)
	proof := VolumeDetailsFor(err)
	if proof == nil || proof.Literal != "missing" || !proof.TokenLooksUSBSuffix || len(got.Bands) != 0 {
		t.Fatal("alias hypothesis upgraded into an asset or emitted no reason")
	}
	_, err = readLocal(context.Background(), base, LocalTrack{MediaRef: ref, OwnNetworkID: otherID, DurationMS: 91450}, nil)
	if VolumeDetailsFor(err) != nil {
		t.Fatal("unowned volume reached the system metadata probe")
	}
}

func TestVolumeReasonDistinguishesFileFromSymlink(t *testing.T) {
	root := t.TempDir()
	view := "Pretend"
	if err := os.WriteFile(filepath.Join(root, view), []byte("not a volume"), 0600); err != nil {
		t.Fatal(err)
	}
	track := LocalTrack{MediaRef: "net://" + localID + "/" + view + "/Music/Exact.flac", OwnNetworkID: localID, DurationMS: 91450}
	_, err := readLocal(context.Background(), root, track, nil)
	d := VolumeDetailsFor(err)
	if d == nil || d.Literal != "not_directory" {
		t.Fatal("non-directory was not distinguished")
	}
	alias := filepath.Join(root, "Link")
	if err := os.Symlink(filepath.Join(root, view), alias); err != nil {
		t.Skip("offline symlink unavailable")
	}
	track.MediaRef = "net://" + localID + "/Link/Music/Exact.flac"
	_, err = readLocal(context.Background(), root, track, nil)
	d = VolumeDetailsFor(err)
	if d == nil || d.Literal != "symlink" {
		t.Fatal("symlink was followed or misclassified")
	}
}
