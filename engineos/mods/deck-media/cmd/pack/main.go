// Package one hash-pinned passive leaf plus the read-only Mod Hub provider.
package main

import (
	"archive/tar"
	"archive/zip"
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"debug/elf"
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"path/filepath"
)

const (
	baselineHash = "cfc5f22e9c55e39afa219a3383d8928612b5cdaa9a0a4da4cb61d06d78350035"
	targetLeaf   = "Skins/EngineOS/UI/CompositeControls/Deck/DeckItem/ArtistSong.qml"
	version      = "0.2.2"
)

type entry struct {
	name string
	mode int64
	data []byte
}

func must[T any](v T, err error) T {
	if err != nil {
		panic(err)
	}
	return v
}
func expect(err error) {
	if err != nil {
		panic(err)
	}
}

func spliceLeaf(base, fragment []byte) []byte {
	id := []byte("    required property int deckIndex\n")
	if bytes.Count(base, id) != 1 || !bytes.Contains(base, []byte("id: artistSong")) ||
		bytes.Contains(base, []byte("id: ozlDeckMedia")) || bytes.Count(fragment, []byte("id: ozlDeckMedia")) != 1 {
		panic("unexpected QML anchor")
	}
	for _, unwanted := range []string{"grabToImage", "saveToFile", "PlanckGUI", "createObject", "QtQuick.Window", "ShaderEffect", "triggeredOnStart: true"} {
		if bytes.Contains(fragment, []byte(unwanted)) {
			panic("unsafe hook in passive overlay: " + unwanted)
		}
	}
	add := append(bytes.Clone(id), append([]byte("\n"), fragment...)...)
	out := bytes.Replace(base, id, add, 1)
	if restored := bytes.Replace(out, add, id, 1); !bytes.Equal(restored, base) {
		panic("original QML leaf not identical after reversing insertion")
	}
	return out
}

func validateManifest(data []byte) {
	var m struct {
		ID      string            `json:"id"`
		Author  string            `json:"author"`
		Version string            `json:"version"`
		Minimum string            `json:"minEngineVersion"`
		Maximum string            `json:"maxEngineVersion"`
		Boards  []string          `json:"supportedBoards"`
		Files   map[string]string `json:"qmlFiles"`
		Script  string            `json:"script"`
	}
	expect(json.Unmarshal(data, &m))
	if m.ID != "deck-media" || m.Author != "ozLTeam" || m.Version != version || m.Minimum != "5.4.0" || m.Maximum != "5.4.0" ||
		len(m.Boards) != 1 || m.Boards[0] != "nh10" || len(m.Files) != 1 || m.Files["ArtistSong.qml"] != targetLeaf || m.Script != "start.sh" {
		panic("unexpected Mod Hub manifest scope")
	}
}

func writeNew(name string, body []byte) {
	f := must(os.OpenFile(name, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600))
	_, err := f.Write(body)
	expect(err)
	expect(f.Close())
}

func main() {
	baseline := flag.String("base", "build/ArtistSong.original.qml", "owner-supplied stock leaf")
	binary := flag.String("binary", "build/deck-media-0.2.2-armv7", "locally built static ARMv7 helper")
	output := flag.String("output", "dist/deck-media-0.2.2.tar.gz", "private installable Mod Hub archive")
	bundle := flag.String("zip", "", "optional delivery ZIP (artifact, checksum, instructions only)")
	flag.Parse()
	base := must(os.ReadFile(*baseline))
	if len(base) != 9379 || fmt.Sprintf("%x", sha256.Sum256(base)) != baselineHash {
		panic("installed leaf does not match the pinned NH10 release")
	}
	publisher := must(os.ReadFile("DeckMediaPublisher.qml.inc"))
	overlay := spliceLeaf(base, publisher)
	helper := must(os.ReadFile(*binary))
	arm := must(elf.NewFile(bytes.NewReader(helper)))
	if arm.Class != elf.ELFCLASS32 || arm.Data != elf.ELFDATA2LSB || arm.Machine != elf.EM_ARM || arm.Type != elf.ET_EXEC {
		panic("helper is not a little-endian ARM ELF executable")
	}
	for _, p := range arm.Progs {
		if p.Type == elf.PT_INTERP {
			panic("helper must not need a dynamic loader")
		}
	}
	expect(arm.Close())
	manifest := must(os.ReadFile("mod.json"))
	validateManifest(manifest)
	items := []entry{
		{"mod.json", 0o644, manifest},
		{"ArtistSong.qml", 0o644, overlay},
		{"bin/deck-media-armv7", 0o755, helper},
		{"start.sh", 0o755, must(os.ReadFile("start.sh"))},
		{"LICENSE.txt", 0o644, must(os.ReadFile("LICENSE.txt"))},
	}
	var compressed bytes.Buffer
	g := gzip.NewWriter(&compressed)
	t := tar.NewWriter(g)
	for _, e := range items {
		expect(t.WriteHeader(&tar.Header{Name: e.name, Mode: e.mode, Size: int64(len(e.data)), Typeflag: tar.TypeReg}))
		_, err := t.Write(e.data)
		expect(err)
	}
	expect(t.Close())
	expect(g.Close())
	if compressed.Len() > 16<<20 {
		panic("too large for Mod Hub")
	}
	sha := sha256.Sum256(compressed.Bytes())
	if *bundle != "" {
		var archive bytes.Buffer
		z := zip.NewWriter(&archive)
		payload := []entry{
			{filepath.Base(*output), 0o644, compressed.Bytes()},
			{"SHA256SUMS.txt", 0o644, []byte(fmt.Sprintf("%x  %s\n", sha, filepath.Base(*output)))},
			{"README.md", 0o644, must(os.ReadFile("README.md"))},
			{"VERIFY-AND-ROLLBACK.md", 0o644, must(os.ReadFile("VERIFY-AND-ROLLBACK.md"))},
		}
		for _, e := range payload {
			h := &zip.FileHeader{Name: e.name, Method: zip.Deflate}
			h.SetMode(os.FileMode(e.mode))
			if e.name == filepath.Base(*output) {
				h.Method = zip.Store
			}
			w := must(z.CreateHeader(h))
			_, err := w.Write(e.data)
			expect(err)
		}
		expect(z.Close())
		writeNew(*bundle, archive.Bytes())
		fmt.Printf("Delivery ZIP %s\nZIP SHA256 %x\n", *bundle, sha256.Sum256(archive.Bytes()))
	}
	writeNew(*output, compressed.Bytes())
	fmt.Printf("Artifact %s\nBytes %d\nSHA256 %x\nVendor leaf SHA256 %s\n", *output, compressed.Len(), sha, baselineHash)
}
