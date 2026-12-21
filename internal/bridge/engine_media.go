package bridge

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"math"
	"mime"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
)

const (
	browserMediaPrefix    = "/api/engine-media/"
	helperMediaPrefix     = "/engine-media/"
	assetDeckHeader       = "X-EngineX-Media-Deck"
	assetGenerationHeader = "X-EngineX-Media-Generation"
	maxArtworkBytes       = 1 << 20
	maxWaveBytes          = 4 << 20
	maxWaveBins           = 720000 // two hours at 100 bins a second (owner plays one-hour mixes)
)

type mediaRequest struct {
	deck       int
	generation string
	asset      string
}

func validASCII(s string, limit int, extra string) bool {
	if len(s) < 1 || len(s) > limit {
		return false
	}
	for i := 0; i < len(s); i++ {
		c := s[i]
		if !(c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || strings.IndexByte(extra, c) >= 0) {
			return false
		}
	}
	return true
}

func parseMediaRequest(u *url.URL) (mediaRequest, bool) {
	if u.RawPath != "" || u.RawQuery != "" || u.ForceQuery || u.Fragment != "" || u.RawFragment != "" {
		return mediaRequest{}, false
	}
	tail, ok := strings.CutPrefix(u.Path, browserMediaPrefix)
	if !ok {
		return mediaRequest{}, false
	}
	p := strings.Split(tail, "/")
	if len(p) != 3 || len(p[0]) != 1 || p[0][0] < '1' || p[0][0] > '4' || !validASCII(p[1], 64, "_-") ||
		(p[2] != "artwork" && p[2] != "waveform" && p[2] != "detail" && p[2] != "console" && p[2] != "progress" && p[2] != "cancel") {
		return mediaRequest{}, false
	}
	return mediaRequest{int(p[0][0] - '0'), p[1], p[2]}, true
}

// Never let a caller pick the authority or filesystem path, or follow an upstream redirect.
// Production Endpoint() is the already authenticated loopback SSH forward.
func mediaLoopback(base string) bool {
	u, err := url.Parse(base)
	if err != nil || u.Scheme != "http" || u.User != nil || u.Opaque != "" || u.RawQuery != "" || u.ForceQuery ||
		u.Fragment != "" || u.RawPath != "" || (u.Path != "" && u.Path != "/") {
		return false
	}
	p, err := strconv.Atoi(u.Port())
	return err == nil && p >= 1 && p <= 65535 && net.ParseIP(u.Hostname()).IsLoopback()
}

func engineMediaHandler(media *mediaRelay) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, engineGeneratedCoverPrefix) {
			serveEngineGeneratedCover(w, r)
			return
		}
		spec, ok := parseMediaRequest(r.URL)
		if !ok {
			http.NotFound(w, r)
			return
		}
		if spec.asset == "cancel" {
			// The only write here: a POST from Studio's own window (the
			// bridge checks Host/Origin before any route).
			if r.Method != http.MethodPost || r.ContentLength > 0 || len(r.TransferEncoding) != 0 {
				w.Header().Set("Allow", http.MethodPost)
				http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
				return
			}
			serveDetailCancel(w, r, media, spec)
			return
		}
		if r.Method != http.MethodGet {
			w.Header().Set("Allow", http.MethodGet)
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		if r.ContentLength > 0 || len(r.TransferEncoding) != 0 {
			http.Error(w, "media GET does not accept a body", http.StatusBadRequest)
			return
		}

		w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
		if spec.asset == "progress" {
			serveDetailProgress(w, r, media, spec)
			return
		}
		if spec.asset == "detail" {
			serveDetailWave(w, r, media, spec)
			return
		}
		at, track, advertised := media.assetSource(spec)
		if !advertised {
			http.NotFound(w, r)
			return
		}

		deck := strconv.Itoa(spec.deck)
		// "console": the detailed wave the console computes itself (Deck Media
		// 0.2.16); only the finished wave crosses the link, never the track.
		wave, source := spec.asset == "waveform" || spec.asset == "console", spec.asset
		if spec.asset == "console" {
			source = "detail"
		}
		target := strings.TrimSuffix(at.base, "/") + helperMediaPrefix + deck + "/" + spec.generation + "/" + source
		req, err := http.NewRequestWithContext(r.Context(), http.MethodGet, target, nil)
		if err != nil {
			http.Error(w, "unable to request media", http.StatusBadGateway)
			return
		}
		req.Host = at.host
		limit, accept := maxArtworkBytes, "image/png, image/jpeg"
		if wave {
			limit, accept = maxWaveBytes, "application/json"
		}
		req.Header.Set("Accept", accept)
		resp, err := media.client.Do(req)
		if err != nil {
			http.Error(w, "media source unavailable", http.StatusBadGateway)
			return
		}
		defer resp.Body.Close()
		switch resp.StatusCode {
		case http.StatusNotFound, http.StatusGone:
			http.NotFound(w, r)
			return
		case http.StatusUnauthorized, http.StatusForbidden:
			http.Error(w, "media access denied", resp.StatusCode)
			return
		case http.StatusServiceUnavailable:
			http.Error(w, "media source not ready", resp.StatusCode)
			return
		case http.StatusUnprocessableEntity:
			http.Error(w, "no detailed waveform", resp.StatusCode)
			return
		case http.StatusAccepted:
			var p struct {
				Percent int `json:"percent"`
			}
			if spec.asset != "console" || json.NewDecoder(io.LimitReader(resp.Body, 256)).Decode(&p) != nil || p.Percent < 0 || p.Percent > 100 {
				http.Error(w, "invalid media reply", http.StatusBadGateway)
				return
			}
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusAccepted)
			_ = json.NewEncoder(w).Encode(p)
			return
		case http.StatusOK:
		default:
			http.Error(w, "invalid media reply", http.StatusBadGateway)
			return
		}
		// The source must consume the currently selected generation, not an arbitrary
		// file. A late/mismatching reply is never forwarded as a cover for the next track.
		if !singleHeader(resp.Header, assetDeckHeader, deck) ||
			!singleHeader(resp.Header, assetGenerationHeader, spec.generation) {
			http.NotFound(w, r)
			return
		}
		if resp.ContentLength > int64(limit) {
			http.Error(w, "media response too large", http.StatusBadGateway)
			return
		}
		mtype, _, mimeErr := mime.ParseMediaType(resp.Header.Get("Content-Type"))
		if mimeErr != nil || wave && mtype != "application/json" ||
			spec.asset == "artwork" && mtype != "image/jpeg" && mtype != "image/png" {
			http.Error(w, "unsupported media type", http.StatusBadGateway)
			return
		}
		data, err := io.ReadAll(io.LimitReader(resp.Body, int64(limit)+1))
		if err != nil || len(data) == 0 || len(data) > limit {
			http.Error(w, "invalid media size", http.StatusBadGateway)
			return
		}
		if spec.asset == "artwork" {
			info, format, err := image.DecodeConfig(bytes.NewReader(data))
			if err != nil || "image/"+format != mtype || info.Width < 1 || info.Height < 1 || info.Width > 2048 || info.Height > 2048 {
				http.Error(w, "invalid deck artwork", http.StatusBadGateway)
				return
			}
		} else {
			data = safeWaveform(data, spec, track)
			if data == nil {
				http.Error(w, "invalid deck waveform", http.StatusBadGateway)
				return
			}
		}
		if active, latest, ok := media.assetSource(spec); !ok || active != at || latest.SourceID != track.SourceID ||
			wave && latest.DurationMS != track.DurationMS {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", mtype)
		w.Header().Set("Content-Length", strconv.Itoa(len(data)))
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(data)
	})
}

func singleHeader(h http.Header, key, expected string) bool {
	values := h.Values(key)
	return len(values) == 1 && values[0] == expected
}

type waveV1 struct {
	Version       int      `json:"version"`
	Deck          int      `json:"deck"`
	SourceID      string   `json:"sourceId"`
	Generation    string   `json:"generation"`
	DurationMS    float64  `json:"durationMs"`
	BinsPerSecond float64  `json:"binsPerSecond"`
	Encoding      string   `json:"encoding"`
	Kind          string   `json:"kind,omitempty"`
	CoverageMS    *float64 `json:"coverageMs,omitempty"`
	Peaks         []int    `json:"peaks,omitempty"`
	RMS           []int    `json:"rms,omitempty"`
	Bands         string   `json:"bands,omitempty"`
}

func safeWaveform(data []byte, spec mediaRequest, track mediaTrack) []byte {
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	var v waveV1
	if decoder.Decode(&v) != nil || decoder.Decode(new(json.RawMessage)) != io.EOF ||
		v.Version != 1 || v.Deck != spec.deck || v.Generation != spec.generation ||
		!validASCII(v.SourceID, 128, ":._-") || v.SourceID != track.SourceID || v.Encoding != "uint8" ||
		v.DurationMS <= 0 || v.DurationMS > 21600000 || v.BinsPerSecond <= 0 || v.BinsPerSecond > 160 {
		return nil
	}
	coverage := v.DurationMS
	switch v.Kind {
	case "native-overview":
		if v.SourceID != "local:"+strconv.Itoa(v.Deck) || track.DurationMS <= 0 ||
			math.Abs(v.DurationMS-track.DurationMS) > 250 || v.CoverageMS == nil || *v.CoverageMS <= 0 ||
			v.Bands == "" || len(v.Peaks) != 0 || len(v.RMS) != 0 {
			return nil
		}
		coverage = *v.CoverageMS
		// Engine may truncate its overview to the preceding whole second.
		// Do not synthesize bins to make it appear to reach the track end.
		if math.Abs(coverage-v.DurationMS) > 100 &&
			math.Abs(coverage-math.Floor(v.DurationMS/1000)*1000) > 0.125 {
			return nil
		}
	case "":
		if v.CoverageMS != nil || v.BinsPerSecond < 1 {
			return nil
		}
	default:
		return nil
	}
	spannedBins := coverage / 1000 * v.BinsPerSecond
	want := int(math.Ceil(spannedBins))
	if want < 2 || want > maxWaveBins || (len(v.Peaks) == 0 && v.Bands == "") {
		return nil
	}
	goodCount := func(n int) bool { return n >= 2 && n <= maxWaveBins && n >= want-1 && n <= want+1 }
	count := len(v.Peaks)
	if v.Bands != "" {
		// Three bytes per bin encode in exactly four unpadded Base64 characters.
		if len(v.Bands)%4 != 0 || !validASCII(v.Bands, maxWaveBins*4, "+/") {
			return nil
		}
		n := len(v.Bands) / 4
		if !goodCount(n) || len(v.Peaks) > 0 && len(v.Peaks) != n ||
			v.Kind == "native-overview" && math.Abs(float64(n)-spannedBins) > float64(n)*1e-6 {
			return nil
		}
		if _, err := base64.StdEncoding.Strict().DecodeString(v.Bands); err != nil {
			return nil
		}
		count = n
	}
	if !goodCount(count) || (len(v.RMS) != 0 && len(v.RMS) != count) {
		return nil
	}
	for _, values := range [][]int{v.Peaks, v.RMS} {
		for _, b := range values {
			if b < 0 || b > 255 {
				return nil
			}
		}
	}
	out, err := json.Marshal(v)
	if err != nil || len(out) > maxWaveBytes {
		return nil
	}
	return out
}
