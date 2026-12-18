package bridge

import (
	"bytes"
	"net/http"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"

	"ozl.dmx.studio/internal/ny27nowplaying"
)

func TestEngineGeneratedCoverCanonicalLocalScope(t *testing.T) {
	var upstreamReads atomic.Int32
	h, _ := bridgeWithMedia(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/status" {
			jsonFixture(w, reportFixture)
			return
		}
		upstreamReads.Add(1)
		http.NotFound(w, r)
	})
	keys := []string{"neutral"}
	for n := 1; n <= 12; n++ {
		keys = append(keys, strconv.Itoa(n)+"A", strconv.Itoa(n)+"B")
	}
	for _, key := range keys {
		path := engineGeneratedCoverPrefix + key + ".jpg"
		asset := requestMedia(h, http.MethodGet, path, nil)
		if asset.Code != 200 || asset.Header().Get("Content-Type") != "image/jpeg" ||
			asset.Header().Get("Cross-Origin-Resource-Policy") != "same-origin" ||
			asset.Header().Get("Cache-Control") != "private, max-age=31536000, immutable" ||
			asset.Header().Get("Content-Length") != strconv.Itoa(asset.Body.Len()) ||
			!bytes.Equal(asset.Body.Bytes(), ny27nowplaying.GeneratedCover(key)) {
			t.Fatalf("%s: noncanonical cover response: %d %#v", key, asset.Code, asset.Header())
		}
	}
	const path = engineGeneratedCoverPrefix + "6A.jpg"
	for _, tc := range []struct {
		method, route string
		edit          func(*http.Request)
		want          int
	}{
		{"HEAD", path, nil, 405},
		{"POST", path, nil, 405},
		{"GET", path, func(r *http.Request) { r.ContentLength = 1 }, 400},
		{"GET", path, func(r *http.Request) { r.Host = "unknown.invalid" }, 403},
		{"GET", path, func(r *http.Request) { r.Header.Set("Origin", "https://unknown.invalid") }, 403},
		{"GET", path, func(r *http.Request) { r.Header.Set("Sec-Fetch-Site", "cross-site") }, 403},
		{"GET", path + "?key=10A", nil, 404},
		{"GET", path + "?", nil, 404},
		{"GET", engineGeneratedCoverPrefix + "6a.jpg", nil, 404},
		{"GET", engineGeneratedCoverPrefix + "%36A.jpg", nil, 404},
		{"GET", engineGeneratedCoverPrefix + "06A.jpg", nil, 404},
		{"GET", engineGeneratedCoverPrefix + "1C.jpg", nil, 404},
		{"GET", engineGeneratedCoverPrefix + "13A.jpg", nil, 404},
		{"GET", engineGeneratedCoverPrefix + "no-key.jpg", nil, 404},
		{"GET", engineGeneratedCoverPrefix + "6A.png", nil, 404},
		{"GET", engineGeneratedCoverPrefix + "neutral.jpg/extra", nil, 404},
		{"GET", engineGeneratedCoverPrefix + "/6A.jpg", nil, 404},
		{"GET", engineGeneratedCoverPrefix + "../6A.jpg", nil, 404},
		{"GET", engineGeneratedCoverPrefix + strings.Repeat("6", 256) + "A.jpg", nil, 404},
	} {
		got := requestMedia(h, tc.method, tc.route, tc.edit)
		if got.Code != tc.want || got.Header().Get("Location") != "" || got.Header().Get("Cache-Control") != "no-store" {
			t.Errorf("%s %s: got %d want %d, headers %v", tc.method, tc.route, got.Code, tc.want, got.Header())
		}
	}
	if upstreamReads.Load() != 0 {
		t.Fatal("cover selection made a device asset request")
	}
}
