package ny27nowplaying

import (
	"bytes"
	"context"
	"encoding/json"
	"image"
	"image/jpeg"
	"image/png"
	"io"
	"math/rand"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func busyCover(seed int64) *image.RGBA {
	img := image.NewRGBA(image.Rect(0, 0, maxCoverSide, maxCoverSide))
	r := rand.New(rand.NewSource(seed))
	for i := 0; i < len(img.Pix); i += 4 {
		img.Pix[i], img.Pix[i+1], img.Pix[i+2], img.Pix[i+3] =
			byte(r.Uint32()), byte(r.Uint32()), byte(r.Uint32()), 255
	}
	return img
}

func TestTwoNoisyCoversAndEscapedMetadataFitTheActualProxyBody(t *testing.T) {
	var protocolImages [2][]byte
	for i := range protocolImages {
		img := busyCover(int64(i) + 504)
		var source bytes.Buffer
		if err := png.Encode(&source, img); err != nil {
			t.Fatal(err)
		}
		encoded := RealCover(source.Bytes(), "image/png")
		if !validSmallJPEG(encoded) || len(encoded) > targetCoverBytes {
			t.Fatal("noisy genuine artwork did not fit its ordinary 5 KiB budget")
		}
		var larger bytes.Buffer
		if err := jpeg.Encode(&larger, img, &jpeg.Options{Quality: 85}); err != nil {
			t.Fatal(err)
		}
		if !validSmallJPEG(larger.Bytes()) || larger.Len() <= targetCoverBytes {
			t.Fatalf("invalid high-entropy fixture length %d", larger.Len())
		}
		protocolImages[i] = larger.Bytes()
	}
	now := time.Now()
	row := func(deck int) ObservedDeck {
		// A literal ampersand expands to six bytes in Go JSON. Cover the
		// escaped representation, not only the sum of the UTF-8 strings.
		return ObservedDeck{Deck: deck, Generation: "distinct_generation", Title: strings.Repeat("&", 160),
			Artist: strings.Repeat("&", 120), CoverJPEG: protocolImages[deck-1], CoverKind: "real",
			DurationSeconds: 86400, Until: now.Add(time.Second)}
	}
	var received atomic.Int32
	p := fixturePublisher(t, func(w http.ResponseWriter, r *http.Request) {
		received.Add(1)
		data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 16<<10))
		if err != nil {
			w.WriteHeader(413)
			return
		}
		var body wirePayload
		if len(data) > maxWireBytes || int64(len(data)) != r.ContentLength ||
			json.Unmarshal(data, &body) != nil || len(body.Decks) != 2 {
			t.Error("actual marshalled HTTPS payload did not fit")
			w.WriteHeader(400)
			return
		}
		for i, d := range body.Decks {
			if d.Deck != i+1 || d.Title != row(i+1).Title || d.Artist != row(i+1).Artist ||
				d.CoverKind != "real" || !validSmallJPEG(d.CoverJPEG) || len(d.CoverJPEG) > targetCoverBytes {
				t.Error("constrained wire lost, mixed or mislabeled a real cover")
			}
		}
		w.WriteHeader(http.StatusNoContent)
	})
	w := p.project(Sample{Decks: []ObservedDeck{row(1), row(2)}, Bound: func() bool { return true }}, now)
	unsafe, err := json.Marshal(w)
	if err != nil || len(unsafe) <= 16<<10 {
		t.Fatal("test must exercise the real reverse-proxy limit")
	}
	safe, err := marshalBudget(w)
	if err != nil || len(safe) > maxWireBytes {
		t.Fatalf("too large after fitting: %d (%v)", len(safe), err)
	}
	if result := p.put(context.Background(), safe, now); !result.ok {
		t.Fatal("mock reverse proxy rejected the bounded update")
	}
	if result := p.put(context.Background(), unsafe, now); !result.permanent || received.Load() != 1 {
		t.Fatal("sender guard allowed an oversized request onto the wire")
	}
	t.Logf("two noisy JPEGs with worst-case escaped text: %d -> %d actual HTTP body bytes", len(unsafe), len(safe))
}
