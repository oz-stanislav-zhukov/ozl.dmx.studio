package main

import (
	"bytes"
	"encoding/binary"
	"image"
	"image/color"
	_ "image/jpeg"
	"image/png"
	"io"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"strings"
)

const (
	maxTagBytes      = 4 << 20
	maxEmbeddedBytes = 1 << 20
	maxInputPixels   = 2048 * 2048
	artworkEdge      = 160
	maxArtworkBytes  = 256 << 10
)

// mountedTrack never accepts a drive/UNC URI, requests a remote file, looks up
// a track by name, or discovers other files. It only transfers a normalized
// current local MP3 identity beneath an allowed media mount.
func mountedTrack(ref string) (root, rel string, ok bool) {
	if len(ref) < 1 || len(ref) > 4096 {
		return "", "", false
	}
	p := ref
	if strings.HasPrefix(ref, "file:///") {
		u, err := url.Parse(ref)
		if err != nil || u.Scheme != "file" || u.Host != "" || u.User != nil || u.Opaque != "" ||
			u.ForceQuery || u.RawQuery != "" || u.Fragment != "" || u.RawFragment != "" {
			return "", "", false
		}
		escaped := strings.ToLower(u.EscapedPath())
		if strings.Contains(escaped, "%2f") || strings.Contains(escaped, "%5c") {
			return "", "", false
		}
		p = u.Path
	}
	if !strings.HasPrefix(p, "/") || strings.Contains(p, "\\") || bounded(p, 4096) != p ||
		path.Clean(p) != p || !strings.EqualFold(path.Ext(p), ".mp3") {
		return "", "", false
	}
	for _, mount := range []string{"/media", "/mnt"} {
		if suffix, ok := strings.CutPrefix(p, mount+"/"); ok && strings.Contains(suffix, "/") {
			return mount, suffix, true
		}
	}
	return "", "", false
}

func localArtwork(ref string) []byte {
	root, rel, ok := mountedTrack(ref)
	if !ok {
		return nil
	}
	return mountedArtwork(root, rel)
}

func mountedArtwork(root, rel string) []byte {
	f := openTrack(root, rel)
	if f == nil {
		return nil
	}
	defer f.Close()
	return embeddedArtwork(f)
}

func openTrack(root, rel string) *os.File {
	if !filepath.IsAbs(root) || !filepath.IsLocal(filepath.FromSlash(rel)) ||
		!strings.EqualFold(filepath.Ext(rel), ".mp3") {
		return nil
	}
	mount, err := filepath.EvalSymlinks(root)
	if err != nil {
		return nil
	}
	real, err := filepath.EvalSymlinks(filepath.Join(mount, filepath.FromSlash(rel)))
	if err != nil {
		return nil
	}
	under, err := filepath.Rel(mount, real)
	if err != nil || under == "." || !filepath.IsLocal(under) ||
		!strings.EqualFold(filepath.Ext(under), ".mp3") {
		return nil
	}
	view, err := os.OpenRoot(mount)
	if err != nil {
		return nil
	}
	defer view.Close()
	before, err := view.Lstat(under)
	if err != nil || !before.Mode().IsRegular() {
		return nil
	}
	f, err := openArtworkFile(view, under)
	if err != nil {
		return nil
	}
	after, err := f.Stat()
	if err != nil || !after.Mode().IsRegular() || !os.SameFile(before, after) {
		f.Close()
		return nil
	}
	return f
}

func syncSafe(b []byte) (int, bool) {
	if len(b) != 4 || (b[0]|b[1]|b[2]|b[3])&0x80 != 0 {
		return 0, false
	}
	return int(b[0])<<21 | int(b[1])<<14 | int(b[2])<<7 | int(b[3]), true
}

func frameID(id []byte) bool {
	for _, b := range id {
		if !(b >= 'A' && b <= 'Z' || b >= '0' && b <= '9') {
			return false
		}
	}
	return true
}

func frontFrame(frame []byte) (string, []byte) {
	if len(frame) < 6 || frame[0] > 3 {
		return "", nil
	}
	e := bytes.IndexByte(frame[1:], 0)
	if e < 1 || e > 64 || len(frame) < e+4 {
		return "", nil
	}
	mime := strings.ToLower(string(frame[1 : e+1]))
	if mime != "image/jpeg" && mime != "image/png" {
		return "", nil
	}
	if frame[e+2] != 3 {
		return "", nil
	} // ID3 APIC front cover, not artist/back/icon
	desc := frame[e+3:]
	end := -1
	if frame[0] == 0 || frame[0] == 3 {
		if i := bytes.IndexByte(desc, 0); i >= 0 {
			end = i + 1
		}
	} else {
		for i := 0; i+1 < len(desc); i += 2 {
			if desc[i] == 0 && desc[i+1] == 0 {
				end = i + 2
				break
			}
		}
	}
	if end < 0 || end == len(desc) || len(desc)-end > maxEmbeddedBytes {
		return "", nil
	}
	return mime, desc[end:]
}

// Reads at most one bounded ID3v2.3/v2.4 tag. Unsupported transforms are
// intentionally not guessed; missing/bad/ambiguous front covers stay absent.
func frontCover(r io.Reader) (string, []byte) {
	var header [10]byte
	if _, err := io.ReadFull(r, header[:]); err != nil || string(header[:3]) != "ID3" ||
		(header[3] != 3 && header[3] != 4) || header[4] != 0 || header[5]&^byte(0x40) != 0 {
		return "", nil
	}
	n, ok := syncSafe(header[6:])
	if !ok || n < 10 || n > maxTagBytes {
		return "", nil
	}
	tag := make([]byte, n)
	if _, err := io.ReadFull(r, tag); err != nil {
		return "", nil
	}
	if header[5]&0x40 != 0 {
		var lenHeader int
		if header[3] == 3 {
			x := binary.BigEndian.Uint32(tag[:4])
			if x < 6 || x > uint32(len(tag)-4) {
				return "", nil
			}
			lenHeader = int(x) + 4
		} else {
			x, ok := syncSafe(tag[:4])
			if !ok || x < 6 || x > len(tag) {
				return "", nil
			}
			lenHeader = x
		}
		tag = tag[lenHeader:]
	}
	var mime string
	var data []byte
	for len(tag) >= 10 && tag[0] != 0 {
		if !frameID(tag[:4]) {
			return "", nil
		}
		var size int
		if header[3] == 4 {
			x, ok := syncSafe(tag[4:8])
			if !ok {
				return "", nil
			}
			size = x
		} else {
			x := binary.BigEndian.Uint32(tag[4:8])
			if x > uint32(len(tag)-10) {
				return "", nil
			}
			size = int(x)
		}
		if size <= 0 || size > len(tag)-10 {
			return "", nil
		}
		if string(tag[:4]) == "APIC" {
			// Do not pretend a known back cover is the front. A styled,
			// compressed, linked or ambiguous front frame is unsupported.
			if tag[9] != 0 {
				return "", nil
			}
			ft, art := frontFrame(tag[10 : 10+size])
			if len(art) > 0 {
				if len(data) > 0 && (ft != mime || !bytes.Equal(data, art)) {
					return "", nil
				}
				mime, data = ft, art
			}
		}
		tag = tag[10+size:]
	}
	return mime, data
}

// Re-encode just the decoded cover pixels into a small PNG, discarding ID3,
// EXIF, labels and paths. Never stream the full file or the whole tag.
func embeddedArtwork(r io.Reader) []byte {
	mime, data := frontCover(r)
	return thumbnail(mime, data)
}

func thumbnail(mime string, data []byte) []byte {
	if len(data) == 0 {
		return nil
	}
	cfg, fmt, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || "image/"+fmt != mime || cfg.Width < 1 || cfg.Height < 1 ||
		cfg.Width > 2048 || cfg.Height > 2048 || cfg.Width*cfg.Height > maxInputPixels {
		return nil
	}
	img, fmt, err := image.Decode(bytes.NewReader(data))
	if err != nil || "image/"+fmt != mime || img.Bounds().Dx() != cfg.Width || img.Bounds().Dy() != cfg.Height {
		return nil
	}
	thumb := image.NewNRGBA(image.Rect(0, 0, artworkEdge, artworkEdge))
	w, h := artworkEdge, artworkEdge
	if cfg.Width > cfg.Height {
		h = artworkEdge * cfg.Height / cfg.Width
	} else {
		w = artworkEdge * cfg.Width / cfg.Height
	}
	if w < 1 || h < 1 {
		return nil
	}
	left, top := (artworkEdge-w)/2, (artworkEdge-h)/2
	b := img.Bounds()
	visible := false
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			v := color.NRGBAModel.Convert(img.At(b.Min.X+(x*cfg.Width+cfg.Width/2)/w, b.Min.Y+(y*cfg.Height+cfg.Height/2)/h)).(color.NRGBA)
			thumb.SetNRGBA(left+x, top+y, v)
			visible = visible || v.A >= 32
		}
	}
	if !visible {
		return nil
	}
	enc := png.Encoder{CompressionLevel: png.BestSpeed}
	var out bytes.Buffer
	if enc.Encode(&out, thumb) != nil || out.Len() > maxArtworkBytes {
		return nil
	}
	return out.Bytes()
}
