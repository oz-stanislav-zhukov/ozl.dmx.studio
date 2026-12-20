package nativewave

import (
	"context"
	"database/sql"
	"os"
	"path/filepath"
	"regexp"
	"sync"
	"time"
)

// Engine keeps stream rows only for the album on its screen and drops those of
// loaded tracks, so the cover of a playing stream is often gone from there.
// Remember which saved cover belongs to which track and album while it is seen.
var (
	streamCatalog = []string{internalVolume, "AppDataUser", "AIR Music Technology", "Engine", "Engine Library", "Database2", "stm.db"}
	albumRef      = regexp.MustCompile("^streaming://AppleMusic/Track/[^/]*%3AC%3Aal%3A([0-9]+)$")
)

type coverIndex struct {
	sync.Mutex
	keys map[string][]byte
	mod  time.Time
	size int64
}

var streamCovers = coverIndex{keys: map[string][]byte{}}

func (c *coverIndex) add(ref string, key []byte) {
	if len(key) == 0 {
		return
	}
	if len(c.keys) > 4000 {
		clear(c.keys)
	}
	c.keys[ref] = key
	if m := albumRef.FindStringSubmatch(ref); m != nil {
		c.keys["album:"+m[1]] = key
	}
}

func (c *coverIndex) find(ref string) []byte {
	c.Lock()
	defer c.Unlock()
	if key := c.keys[ref]; key != nil {
		return key
	}
	if m := albumRef.FindStringSubmatch(ref); m != nil {
		return c.keys["album:"+m[1]]
	}
	return nil
}

// RememberStreamCovers reads the small stream catalog again when it changed.
func RememberStreamCovers(ctx context.Context, base string) {
	ctx, cancel := context.WithTimeout(ctx, 500*time.Millisecond)
	defer cancel()
	root, err := os.OpenRoot(base)
	if err != nil {
		return
	}
	defer root.Close()
	info, err := containedInfo(root, streamCatalog, false)
	if err != nil {
		return
	}
	c := &streamCovers
	c.Lock()
	known := c.mod.Equal(info.ModTime()) && c.size == info.Size()
	c.Unlock()
	if known {
		return
	}
	guard, err := preflightCatalog(root, streamCatalog, info)
	if err != nil {
		return
	}
	db, err := sql.Open("sqlite", readOnlyDSN(filepath.Join(base, filepath.Join(streamCatalog...))))
	if err != nil {
		return
	}
	defer db.Close()
	rows, err := db.QueryContext(ctx, "SELECT t.path, substr(a.hash,1,2049) FROM Track t JOIN AlbumArt a ON a.id=t.albumArtId "+
		"WHERE t.path LIKE 'streaming://AppleMusic/Track/%' ORDER BY t.id DESC LIMIT 1000")
	if err != nil {
		return
	}
	defer rows.Close()
	seen := map[string][]byte{}
	for rows.Next() {
		var ref string
		var key []byte
		if rows.Scan(&ref, &key) != nil {
			return
		}
		seen[ref] = key
	}
	if rows.Err() != nil || guard.verify(root) != nil {
		return
	}
	c.Lock()
	defer c.Unlock()
	for ref, key := range seen {
		c.add(ref, key)
	}
	c.mod, c.size = info.ModTime(), info.Size()
}
