package bridge

import (
	"context"
	"io"
	"mime"
	"net/http"
	"strconv"
	"strings"
	"time"

	"ozl.dmx.studio/internal/ny27nowplaying"
)

type nowPlayingCover struct {
	peer                   nowPlayingPeer
	generation, title, key string
	jpeg                   []byte
	kind                   string
	retry                  time.Time
}

// Never reuse an image across peers or loaded generations. In particular, the
// title is not a track ID. A formerly advertised image may also disappear.
func (s *nowPlayingSource) coverFor(ctx context.Context, at nowPlayingPeer, track mediaTrack, fetch bool) bool {
	slot := &s.covers[track.Deck-1]
	same := slot.peer == at && slot.generation == track.Generation && slot.title == track.Title && slot.key == track.Key
	if !same || slot.kind == "real" && !track.Artwork {
		*slot = nowPlayingCover{peer: at, generation: track.Generation, title: track.Title, key: track.Key}
	}
	attempted := false
	if track.Artwork && fetch && slot.kind != "real" && !time.Now().Before(slot.retry) {
		attempted = true
		slot.retry = time.Now().Add(5 * time.Second)
		if img := s.readNowPlayingCover(ctx, at.media, track); len(img) != 0 {
			slot.jpeg, slot.kind = img, "real"
		}
	}
	if slot.kind == "" {
		if img := ny27nowplaying.GeneratedCover(track.Key); len(img) != 0 {
			slot.jpeg, slot.kind = img, "generated"
		}
	}
	return attempted
}

func (s *nowPlayingSource) readNowPlayingCover(parent context.Context, at mediaLocation, track mediaTrack) []byte {
	if !track.Artwork || track.Deck < 1 || track.Deck > 2 || !liveMediaGeneration(track.Generation) {
		return nil
	}
	ctx, stop := context.WithTimeout(parent, 550*time.Millisecond)
	defer stop()
	deck := strconv.Itoa(track.Deck)
	target := strings.TrimSuffix(at.base, "/") + helperMediaPrefix + deck + "/" + track.Generation + "/artwork"
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, target, nil)
	if err != nil {
		return nil
	}
	req.Host = at.host
	req.Header.Set("Accept", "image/png, image/jpeg")
	resp, err := s.media.client.Do(req)
	if err != nil {
		return nil
	}
	defer resp.Body.Close()
	typ, _, mimeErr := mime.ParseMediaType(resp.Header.Get("Content-Type"))
	if resp.StatusCode != http.StatusOK || resp.ContentLength > maxArtworkBytes || mimeErr != nil ||
		(typ != "image/png" && typ != "image/jpeg") ||
		!singleHeader(resp.Header, assetDeckHeader, deck) ||
		!singleHeader(resp.Header, assetGenerationHeader, track.Generation) {
		return nil
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, maxArtworkBytes+1))
	if err != nil || len(data) > maxArtworkBytes {
		return nil
	}
	return ny27nowplaying.RealCover(data, typ)
}
