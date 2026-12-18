package ny27nowplaying

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"image/color"
	"image/jpeg"
	"strconv"
	"strings"
	"testing"
)

func TestGeneratedCoverNY27PaletteAndBudget(t *testing.T) {
	// Pinned hue wheel across both existing major and minor palettes.
	hues := [...]float64{153, 137, 97, 53, 30, 12, 347, 311, 278, 250, 207, 182}
	references := map[string]color.RGBA{
		"2A":  {0x63, 0xdc, 0xcb, 0xff},
		"3A":  {0xb6, 0xe8, 0x5c, 0xff},
		"3B":  {0x9a, 0xe7, 0x54, 0xff},
		"5A":  {0xff, 0xbb, 0x92, 0xff},
		"5B":  {0xff, 0x9a, 0x55, 0xff},
		"8A":  {0xcb, 0xad, 0xf4, 0xff},
		"10A": {0x7f, 0xcb, 0xff, 0xff},
		"10B": {0x8b, 0xa8, 0xff, 0xff},
	}
	seen := map[[32]byte]string{}
	for i, h := range hues {
		for _, mode := range []string{"A", "B"} {
			key := strconv.Itoa(i+1) + mode
			want := [3]swatch{{h + 12, 68, 79}, {h, 66, 51}, {h - 14, 52, 24}}
			if mode == "B" {
				want = [3]swatch{{h + 12, 94, 69}, {h, 85, 53}, {h - 14, 78, 22}}
			}
			pal := paletteFor(key)
			if ink, ok := references[key]; ok {
				if pal.first.rgb() != ink || pal.center.h != pal.last.h ||
					pal.center.s != want[1].s || pal.last.s != want[2].s {
					t.Fatalf("%s: approved reference tone not preserved", key)
				}
			} else if [3]swatch{pal.first, pal.center, pal.last} != want {
				t.Fatalf("%s: original wheel palette changed", key)
			}
			got := GeneratedCover(key)
			hash := sha256.Sum256(got)
			if seen[hash] != "" || !validSmallJPEG(got) || len(got) > generatedCoverBytes {
				t.Fatalf("%s: invalid, duplicate (%s), or oversized (%d)", key, seen[hash], len(got))
			}
			seen[hash] = key
			cfg, err := jpeg.DecodeConfig(bytes.NewReader(got))
			if err != nil || cfg.Width != 128 || cfg.Height != 128 {
				t.Fatalf("%s: expected 128px JPEG, got %v (%v)", key, cfg, err)
			}
		}
	}
	if len(seen) != 24 || !bytes.Equal(GeneratedCover(" 8b "), GeneratedCover("8B")) {
		t.Fatal("not all 24 Camelot values preserved, or their normalization changed")
	}
}

func TestGeneratedCoverOwnsResultAndIgnoresCase(t *testing.T) {
	for _, key := range []string{"6A", "10A", "neutral"} {
		v := GeneratedCover(key)
		pinned := bytes.Clone(v)
		v[0] ^= 0xff
		if !bytes.Equal(pinned, GeneratedCover(key)) {
			t.Fatal("caller could mutate shared cache", key)
		}
	}
	if CamelotCoverKey(" 10a ") != "10A" || CamelotCoverKey("06A") != "" || CamelotCoverKey("neutral") != "" {
		t.Fatal("canonical key vocabulary changed")
	}
}

func TestGeneratedCoverNY27UnknownIsNeutral(t *testing.T) {
	want := GeneratedCover("")
	for _, k := range []string{"??", "0A", "13B", "05A", "Em", "2C", "10A/10B"} {
		if !bytes.Equal(want, GeneratedCover(k)) {
			t.Fatalf("guessed a key or decoration from the title: %q", k)
		}
	}
	img, err := jpeg.Decode(bytes.NewReader(want))
	if err != nil || img.Bounds().Dx() != 128 {
		t.Fatalf("invalid neutral cover: %v", err)
	}
	for y := 0; y < 128; y++ {
		for x := 0; x < 128; x++ {
			r, g, b, _ := img.At(x, y).RGBA()
			if r != g || r != b {
				t.Fatal("unknown key cover is not neutral grayscale")
			}
		}
	}
}

func TestGeneratedCoverNY27MarkGeometry(t *testing.T) {
	for _, p := range [][2]float64{{92, 35}, {87, 40}, {92, 45}, {96, 40}} {
		_, accent := coverMarks(p[0], p[1])
		if accent < 0.85 {
			t.Fatal("registration mark arm missing at", p)
		}
	}
	for _, p := range [][2]float64{{12, 101}, {44, 85}, {84, 65}, {108, 53}} {
		_, accent := coverMarks(p[0], p[1])
		if accent < 0.6 || accent > 0.7 {
			t.Fatal("ascending slash missing or doubled at", p)
		}
	}
	for _, p := range [][2]float64{{84, 71}, {87, 35}, {96, 45}, {54, 43}} {
		_, accent := coverMarks(p[0], p[1])
		if accent != 0 {
			t.Fatal("unexpected bright ornament at", p)
		}
	}
	grid, _ := coverMarks(8, 20)
	if grid < 0.22 {
		t.Fatal("missing grid line")
	}
	grid, _ = coverMarks(20, 22)
	if grid != 0 {
		t.Fatal("grid should leave quiet negative space")
	}
}

func TestGeneratedCoverNY27TwoDeckWireBudget(t *testing.T) {
	for _, key := range []string{"3A", "5B", "8A", "10B", ""} {
		other := "11A"
		track := func(deck int, key string) wireDeck {
			return wireDeck{
				Deck: deck, TrackID: strings.Repeat("a", 64), DurationSeconds: 86400,
				Title: strings.Repeat("&", 160), Artist: strings.Repeat("&", 120),
				CoverJPEG: GeneratedCover(key), CoverKind: "generated",
			}
		}
		want := []wireDeck{track(1, key), track(2, other)}
		body, err := marshalBudget(wirePayload{Decks: want})
		if err != nil || len(body) > maxWireBytes {
			t.Fatalf("%s: canonical covers do not fit escaped metadata: %d %v", key, len(body), err)
		}
		var wire wirePayload
		if err := json.Unmarshal(body, &wire); err != nil || len(wire.Decks) != 2 {
			t.Fatalf("invalid canonical cover wire: %v", err)
		}
		for i, deck := range wire.Decks {
			if deck.CoverKind != "generated" || !bytes.Equal(deck.CoverJPEG, want[i].CoverJPEG) {
				t.Fatalf("%s: publisher silently re-encoded preset %d", key, i+1)
			}
		}
	}
}
