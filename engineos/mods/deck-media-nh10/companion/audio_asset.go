package main

import (
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

// maxAudioBytes bounds one track file served to the PC (detailed waveform).
const maxAudioBytes = 256 << 20

var audioTypes = map[string]string{".mp3": "audio/mpeg", ".wav": "audio/wav"}

// serveAudio streams the exact track file that the saved-overview proof
// matched (same size and mtime), only while that deck generation is fresh.
// The PC decodes it; the console only reads the file. Read only, no Range.
func (s *store) serveAudio(w http.ResponseWriter, r *http.Request, deck int, deckText, generation string) {
	s.mu.Lock()
	var audio = struct {
		path string
		size int64
		mod  time.Time
	}{}
	ok := deck >= 1 && deck <= len(s.decks)
	if ok {
		row := &s.decks[deck-1]
		ok = fresh(row, time.Now()) && row.Generation == generation && row.Waveform && row.wave.audio.Path != ""
		if ok {
			audio.path, audio.size, audio.mod = row.wave.audio.Path, row.wave.audio.Size, row.wave.audio.ModTime
		}
	}
	s.mu.Unlock()
	typ := audioTypes[strings.ToLower(filepath.Ext(audio.path))]
	if !ok || typ == "" || audio.size <= 0 || audio.size > maxAudioBytes {
		http.NotFound(w, r)
		return
	}
	f, err := os.Open(audio.path)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil || !info.Mode().IsRegular() || info.Size() != audio.size || !info.ModTime().Equal(audio.mod) {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("X-EngineX-Media-Deck", deckText)
	w.Header().Set("X-EngineX-Media-Generation", generation)
	w.Header().Set("Content-Type", typ)
	w.Header().Set("Content-Length", strconv.FormatInt(audio.size, 10))
	w.Header().Set("Cache-Control", "no-store")
	// The server's 2 s write timeout is for small JSON; a track needs longer.
	// Studio reads at 1 MiB/s: a long mix needs more than 90 s, so give it
	// time for 256 KiB/s on top of the 90 s.
	_ = http.NewResponseController(w).SetWriteDeadline(time.Now().Add(90*time.Second + time.Duration(audio.size/(256<<10))*time.Second))
	w.WriteHeader(http.StatusOK)
	_, _ = io.Copy(w, io.LimitReader(f, audio.size))
}
