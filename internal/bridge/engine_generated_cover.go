package bridge

import (
	"net/http"
	"strconv"
	"strings"

	"ozl.dmx.studio/internal/ny27nowplaying"
)

// The artwork recipe is part of this path's version. Bump it if the bytes for
// a key change so an upgraded local Studio cannot keep an old cached texture.
const engineGeneratedCoverPrefix = browserMediaPrefix + "cover-v1/"

func serveEngineGeneratedCover(w http.ResponseWriter, r *http.Request) {
	u := r.URL
	if u.RawPath != "" || u.RawQuery != "" || u.ForceQuery || u.Fragment != "" || u.RawFragment != "" || u.Opaque != "" {
		http.NotFound(w, r)
		return
	}
	name, _ := strings.CutPrefix(u.Path, engineGeneratedCoverPrefix)
	key, ok := strings.CutSuffix(name, ".jpg")
	if !ok || key == "" || key != "neutral" && ny27nowplaying.CamelotCoverKey(key) != key {
		http.NotFound(w, r)
		return
	}
	if r.Method != http.MethodGet {
		w.Header().Set("Allow", http.MethodGet)
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if r.ContentLength > 0 || len(r.TransferEncoding) != 0 {
		http.Error(w, "cover GET does not accept a body", http.StatusBadRequest)
		return
	}
	jpeg := ny27nowplaying.GeneratedCover(key)
	if len(jpeg) == 0 {
		http.Error(w, "generated cover unavailable", http.StatusServiceUnavailable)
		return
	}

	// The enclosing Engine-media dispatch already enforces the bridge's local
	// Host and Origin rules. No track metadata or device asset is read here.
	w.Header().Set("Content-Type", "image/jpeg")
	w.Header().Set("Content-Length", strconv.Itoa(len(jpeg)))
	w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
	w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
	_, _ = w.Write(jpeg)
}
