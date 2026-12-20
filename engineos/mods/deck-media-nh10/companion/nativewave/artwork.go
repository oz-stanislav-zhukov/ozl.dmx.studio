package nativewave

import (
	"context"
	"crypto/sha1"
	"encoding/base64"
	"encoding/hex"
	"io"
	"math"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const internalVolume = "az01-internal"

func appleTrack(t LocalTrack) bool {
	return strings.HasPrefix(t.MediaRef, "streaming://AppleMusic/Track/") && t.TrackURI == "" && t.DurationMS > 0 && t.DurationMS <= 21600000
}

// Engine indexes its existing thumbnail cache by SHA-1 of the decoded URL.
// Never request that URL or use URL components as filesystem paths.
func cachedCover(root *os.Root, volume string, key []byte, streaming bool) []byte {
	var parts []string
	if streaming {
		encoded, ok := strings.CutPrefix(string(key), "image://streaming/")
		if !ok || len(key) > 2048 {
			return nil
		}
		raw, err := url.PathUnescape(encoded)
		if err != nil || !strings.HasPrefix(raw, "https://") {
			return nil
		}
		sum := sha1.Sum([]byte(raw))
		parts = []string{internalVolume, "images", hex.EncodeToString(sum[:]) + ".jpg"}
	} else {
		if len(key) != 20 {
			return nil
		}
		parts = []string{volume, "Engine Library", "Artwork", base64.RawURLEncoding.EncodeToString(key) + ".jpg"}
	}
	info, err := containedInfo(root, parts, false)
	if err != nil || info.Size() > 512<<10 {
		return nil
	}
	f, err := root.Open(filepath.Join(parts...))
	if err != nil {
		return nil
	}
	defer f.Close()
	current, err := f.Stat()
	if err != nil || !os.SameFile(current, info) {
		return nil
	}
	data, err := io.ReadAll(io.LimitReader(f, info.Size()))
	if err != nil || int64(len(data)) != info.Size() {
		return nil
	}
	return data
}

// Only saved display data is exposed. There is no local audio handle for a stream.
func readApple(ctx context.Context, base string, t LocalTrack) (MatchedOverview, error) {
	ctx, cancel := context.WithTimeout(ctx, 500*time.Millisecond)
	defer cancel()
	root, err := os.OpenRoot(base)
	if err != nil {
		return MatchedOverview{}, fail(OutcomeMediaRoot)
	}
	defer root.Close()
	parts := streamCatalog
	RememberStreamCovers(ctx, base)
	info, err := containedInfo(root, parts, false)
	if err != nil {
		return MatchedOverview{}, fail(OutcomeCatalogFile)
	}
	guard, err := preflightCatalog(root, parts, info)
	if err != nil {
		return MatchedOverview{}, err
	}
	check := func() error {
		now, e := containedInfo(root, parts, false)
		if e != nil || !os.SameFile(info, now) {
			return fail(OutcomeIdentityChanged)
		}
		return guard.verify(root)
	}
	result, err := catalogOverview(ctx, filepath.Join(base, filepath.Join(parts...)), t.MediaRef, check)
	if err != nil {
		if len(result.artKey) == 0 {
			result.artKey = streamCovers.find(t.MediaRef)
		}
		if len(result.artKey) > 0 && check() == nil {
			result.CoverJPEG = cachedCover(root, internalVolume, result.artKey, true)
		}
		return result, err
	}
	if math.Abs(result.DurationMS()-t.DurationMS) > 250 {
		return MatchedOverview{}, fail(OutcomeDuration)
	}
	result.CoverJPEG = cachedCover(root, internalVolume, result.artKey, true)
	return result, check()
}
