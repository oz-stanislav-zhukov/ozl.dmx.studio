package bridge

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"sync"
	"time"
)

// Finished detailed waves are small (a 24-minute mix is about half a
// megabyte), so they are kept on disk: a track loaded again does not go
// through the download and analysis twice (owner's request 2026-12-21).
// A track is known by title, artist and Engine's length; the deck, source and
// generation are filled in again for every load. Settings can clear it all.
const waveDiskMost = 256 << 20

type diskWave struct {
	DurationMS    float64 `json:"durationMs"`
	BinsPerSecond float64 `json:"binsPerSecond"`
	Bands         string  `json:"bands"`
}

var waveDisk = struct {
	sync.Mutex
	dir string
}{}

func waveDiskDir() string {
	waveDisk.Lock()
	defer waveDisk.Unlock()
	if waveDisk.dir == "" {
		base, err := os.UserCacheDir()
		if err != nil {
			return ""
		}
		waveDisk.dir = filepath.Join(base, "ozl.dmx.studio", "waves")
	}
	return waveDisk.dir
}

func waveDiskName(track mediaTrack) string {
	if track.Title == "" || track.DurationMS <= 0 {
		return ""
	}
	sum := sha256.Sum256([]byte(track.Title + "\x00" + track.Artist + "\x00" + strconv.FormatInt(int64(math.Round(track.DurationMS)), 10)))
	return hex.EncodeToString(sum[:16]) + ".json"
}

// loadDiskWave returns the wave JSON for this load, or nil.
func loadDiskWave(spec mediaRequest, track mediaTrack) []byte {
	dir, name := waveDiskDir(), waveDiskName(track)
	if dir == "" || name == "" {
		return nil
	}
	data, err := os.ReadFile(filepath.Join(dir, name))
	if err != nil || len(data) > 8<<20 {
		return nil
	}
	var w diskWave
	if json.Unmarshal(data, &w) != nil || w.Bands == "" || w.BinsPerSecond <= 0 || math.Abs(w.DurationMS-track.DurationMS) > 1 {
		return nil
	}
	now := time.Now()
	_ = os.Chtimes(filepath.Join(dir, name), now, now) // recently used stays longest
	body, err := json.Marshal(waveV1{Version: 1, Deck: spec.deck, SourceID: track.SourceID, Generation: spec.generation,
		DurationMS: w.DurationMS, BinsPerSecond: w.BinsPerSecond, Encoding: "uint8", Bands: w.Bands})
	if err != nil {
		return nil
	}
	return body
}

func saveDiskWave(track mediaTrack, body []byte) {
	dir, name := waveDiskDir(), waveDiskName(track)
	if dir == "" || name == "" {
		return
	}
	var w waveV1
	if json.Unmarshal(body, &w) != nil || w.Bands == "" {
		return
	}
	data, err := json.Marshal(diskWave{w.DurationMS, w.BinsPerSecond, w.Bands})
	if err != nil || os.MkdirAll(dir, 0o700) != nil {
		return
	}
	tmp := filepath.Join(dir, name+".tmp")
	if os.WriteFile(tmp, data, 0o600) != nil || os.Rename(tmp, filepath.Join(dir, name)) != nil {
		_ = os.Remove(tmp)
		return
	}
	trimWaveDisk(dir)
}

// The oldest waves go first once the folder passes waveDiskMost.
func trimWaveDisk(dir string) {
	entries, _ := os.ReadDir(dir)
	type file struct {
		path string
		size int64
		at   time.Time
	}
	var files []file
	var total int64
	for _, e := range entries {
		info, err := e.Info()
		if err != nil || !info.Mode().IsRegular() {
			continue
		}
		files = append(files, file{filepath.Join(dir, e.Name()), info.Size(), info.ModTime()})
		total += info.Size()
	}
	sort.Slice(files, func(i, j int) bool { return files[i].at.Before(files[j].at) })
	for _, f := range files {
		if total <= waveDiskMost {
			break
		}
		if os.Remove(f.path) == nil {
			total -= f.size
		}
	}
}

func waveDiskUsage() (count int, size int64) {
	entries, _ := os.ReadDir(waveDiskDir())
	for _, e := range entries {
		if info, err := e.Info(); err == nil && info.Mode().IsRegular() {
			count++
			size += info.Size()
		}
	}
	return
}

// GET /api/wave-cache: how many waves and bytes; DELETE clears them.
func waveCacheHandler(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
	case http.MethodDelete:
		if dir := waveDiskDir(); dir != "" {
			entries, _ := os.ReadDir(dir)
			for _, e := range entries {
				_ = os.Remove(filepath.Join(dir, e.Name()))
			}
		}
	default:
		w.Header().Set("Allow", "GET, DELETE")
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	count, size := waveDiskUsage()
	body, _ := json.Marshal(map[string]int64{"waves": int64(count), "bytes": size})
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Content-Length", strconv.Itoa(len(body)))
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(body)
}
