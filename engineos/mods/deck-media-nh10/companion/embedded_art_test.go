package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/binary"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"io"
	"os"
	"path/filepath"
	"testing"
)

func safeNumber(n int) []byte {
	return []byte{byte(n>>21) & 127, byte(n>>14) & 127, byte(n>>7) & 127, byte(n) & 127}
}

func fixtureAPIC(v byte, typ byte, mime string, image []byte) []byte {
	payload := append([]byte{0}, []byte(mime)...)
	payload = append(payload, 0, typ, 0)
	payload = append(payload, image...)
	frame := []byte("APIC")
	if v == 4 {
		frame = append(frame, safeNumber(len(payload))...)
	} else {
		var n [4]byte
		binary.BigEndian.PutUint32(n[:], uint32(len(payload)))
		frame = append(frame, n[:]...)
	}
	frame = append(frame, 0, 0)
	return append(frame, payload...)
}

func fixtureID3(version byte, frames ...[]byte) []byte {
	var data []byte
	for _, frame := range frames {
		data = append(data, frame...)
	}
	header := append([]byte{'I', 'D', '3', version, 0, 0}, safeNumber(len(data))...)
	return append(header, data...)
}

type tagOnlyReader struct {
	r     *bytes.Reader
	reads int
}

func (x *tagOnlyReader) Read(p []byte) (int, error) {
	x.reads++
	if x.r.Len() == 0 {
		return 0, fmt.Errorf("read past metadata into audio")
	}
	return x.r.Read(p)
}

func TestEmbeddedArtReadsBoundedExactFrontTagOnly(t *testing.T) {
	raw := testCover(t, color.NRGBA{140, 15, 77, 255})
	for _, version := range []byte{3, 4} {
		body := fixtureID3(version, fixtureAPIC(version, 4, "image/png", testCover(t, color.Black)),
			fixtureAPIC(version, 3, "image/png", raw))
		r := &tagOnlyReader{r: bytes.NewReader(body)}
		art := embeddedArtwork(r)
		if r.reads != 2 || len(art) == 0 {
			t.Fatalf("v%d: did not read only metadata", version)
		}
		p, err := png.Decode(bytes.NewReader(art))
		if err != nil || p.Bounds().Dx() != artworkEdge || p.Bounds().Dy() != artworkEdge {
			t.Fatal(err)
		}
		r1, g, b, a := p.At(80, 80).RGBA()
		if r1 != 140*257 || g != 15*257 || b != 77*257 || a != 65535 {
			t.Fatal("expected exact embedded front-cover pixels")
		}
	}
}

func TestUnsupportedOrAmbiguousArtworkRemainsAbsent(t *testing.T) {
	good := testCover(t, color.White)
	oversized := append([]byte{'I', 'D', '3', 4, 0, 0}, safeNumber(maxTagBytes+1)...)
	r := &tagOnlyReader{r: bytes.NewReader(oversized)}
	if embeddedArtwork(r) != nil || r.reads != 1 {
		t.Fatal("oversized tag read past the header")
	}
	for _, v := range [][]byte{
		fixtureID3(4, fixtureAPIC(4, 4, "image/png", good)),
		fixtureID3(4, fixtureAPIC(4, 3, "-->", []byte("https://other.invalid/x"))),
		fixtureID3(4, fixtureAPIC(4, 3, "image/jpeg", good)),
		fixtureID3(4, fixtureAPIC(4, 3, "image/png", testCover(t, color.Transparent))),
		fixtureID3(4, fixtureAPIC(4, 3, "image/png", good), fixtureAPIC(4, 3, "image/png", testCover(t, color.Black))),
		fixtureID3(4, fixtureAPIC(4, 3, "image/png", []byte("unreadable image"))),
		fixtureID3(4, fixtureAPIC(4, 3, "image/png", make([]byte, maxEmbeddedBytes+1))),
	} {
		if len(embeddedArtwork(bytes.NewReader(v))) != 0 {
			t.Fatal("accepted unsupported cover")
		}
	}
}

func TestBoundedMountedPathsAndSymlinkEscape(t *testing.T) {
	for _, ref := range []string{"https://other.invalid/one.mp3", "file://somehost/media/usb/one.mp3", "file:///etc/one.mp3",
		"file:///media/usb/../one.mp3", "file:///media/usb/%2e%2e/one.mp3", "file:///media/usb%2Fone.mp3", "file:///mnt/usb/not.mp3?name=one", "/media/usb/no.wav"} {
		if _, _, ok := mountedTrack(ref); ok {
			t.Fatalf("untrusted ref accepted: %q", ref)
		}
	}
	if root, rel, ok := mountedTrack("file:///media/usb/QA%20track.mp3"); !ok || root != "/media" || rel != "usb/QA track.mp3" {
		t.Fatalf("valid mounted ref: %q,%q,%v", root, rel, ok)
	}
	root, outside := t.TempDir(), t.TempDir()
	if err := os.Mkdir(filepath.Join(root, "usb"), 0o700); err != nil {
		t.Fatal(err)
	}
	body := fixtureID3(4, fixtureAPIC(4, 3, "image/png", testCover(t, color.White)))
	inside := filepath.Join(root, "usb", "track.mp3")
	if err := os.WriteFile(inside, body, 0o600); err != nil {
		t.Fatal(err)
	}
	if mountedArtwork(root, "usb/track.mp3") == nil {
		t.Fatal("regular in-root fixture was not decoded")
	}
	if err := os.Mkdir(filepath.Join(root, "usb", "directory.mp3"), 0o700); err != nil {
		t.Fatal(err)
	}
	if mountedArtwork(root, "usb/directory.mp3") != nil {
		t.Fatal("accepted directory")
	}
	if mountedArtwork(root, "../other.mp3") != nil {
		t.Fatal("accepted traversal")
	}
	external := filepath.Join(outside, "outside.mp3")
	if err := os.WriteFile(external, body, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(external, filepath.Join(root, "usb", "link.mp3")); err != nil {
		t.Skipf("OS did not permit symlink creation: %v", err)
	}
	if mountedArtwork(root, "usb/link.mp3") != nil {
		t.Fatal("symlink escaped approved root")
	}
}

func TestOwnerGeneratedControlMP3(t *testing.T) {
	f, err := os.Open(filepath.Join("..", "..", "..", "QA", "Deck Media Cover Test.mp3"))
	if os.IsNotExist(err) {
		t.Skip("optional owner-generated cover fixture is not present")
	}
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	source, err := io.ReadAll(f)
	if err != nil {
		t.Fatal(err)
	}
	mime, embedded := frontCover(bytes.NewReader(source))
	sourceDim, sourceFmt, err := image.DecodeConfig(bytes.NewReader(embedded))
	if err != nil || sourceFmt != "jpeg" || mime != "image/jpeg" {
		t.Fatal(mime, sourceFmt, err)
	}
	art := embeddedArtwork(bytes.NewReader(source))
	t.Logf("QA MP3 sha256=%x bytes=%d; embedded %s %dx%d sha256=%x bytes=%d; normalized PNG sha256=%x bytes=%d",
		sha256.Sum256(source), len(source), mime, sourceDim.Width, sourceDim.Height, sha256.Sum256(embedded), len(embedded), sha256.Sum256(art), len(art))
	if len(art) == 0 {
		t.Fatal("built reader did not recover the owner's test picture")
	}
	cfg, err := png.DecodeConfig(bytes.NewReader(art))
	if err != nil || cfg.Width != 160 || cfg.Height != 160 {
		t.Fatal(cfg, err)
	}
}

var _ io.Reader = (*tagOnlyReader)(nil)
