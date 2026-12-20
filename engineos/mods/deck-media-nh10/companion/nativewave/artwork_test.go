package nativewave

import (
	"context"
	"database/sql"
	"os"
	"path/filepath"
	"testing"
)

func TestAppleDisplayAssetsByExactURI(t *testing.T) {
	root := t.TempDir()
	volume := filepath.Join(internalVolume, "AppDataUser", "AIR Music Technology", "Engine")
	const uri = "streaming://AppleMusic/Track/123%3A%3AC"
	blob, wave := packedAnalysis(t, 91.45, 91, []byte{200, 5, 10, 1, 3, 221, 2, 200, 7})
	fixtureCatalog(t, root, volume, func(db *sql.DB) {
		insertRow(t, db, 41, uri, blob, wave)
		if _, err := db.Exec("ALTER TABLE Track ADD COLUMN albumArtId INTEGER DEFAULT 1; CREATE TABLE AlbumArt(id INTEGER PRIMARY KEY,hash BLOB); INSERT INTO AlbumArt VALUES(1,'image://streaming/https%3A%2F%2Fexample.org%2Fcover.jpg')"); err != nil {
			t.Fatal(err)
		}
	})
	dir := filepath.Join(root, volume, "Engine Library", "Database2")
	if err := os.Rename(filepath.Join(dir, "m.db"), filepath.Join(dir, "stm.db")); err != nil {
		t.Fatal(err)
	}
	addAudio(t, root, internalVolume, "images", "5a901b9ca2726d9146ea5543c30ced6e4df57329.jpg")
	tr := LocalTrack{MediaRef: uri, DurationMS: 91450}
	got, err := ReadLocal(context.Background(), root, tr)
	if err != nil || got.TrackID != 41 || len(got.CoverJPEG) == 0 || got.Audio.Path != "" {
		t.Fatalf("unexpected streaming result: %v, id %d", err, got.TrackID)
	}
	tr.DurationMS += 1000
	if _, err = ReadLocal(context.Background(), root, tr); err == nil {
		t.Fatal("accepted wrong duration")
	}
	tr.DurationMS = 91450
	tr.MediaRef += "9"
	if _, err = ReadLocal(context.Background(), root, tr); err == nil {
		t.Fatal("accepted a different version")
	}
}

func TestEngineArtworkName(t *testing.T) {
	base := t.TempDir()
	addAudio(t, base, "USB", "Engine Library", "Artwork", "AAAAAAAAAAAAAAAAAAAAAAAAAAA.jpg")
	root, err := os.OpenRoot(base)
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	if len(cachedCover(root, "USB", make([]byte, 20), false)) == 0 || cachedCover(root, "USB", make([]byte, 19), false) != nil {
		t.Fatal("invalid USB cache lookup")
	}
}
