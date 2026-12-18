package ny27nowplaying

import (
	"bytes"
	"image"
	"image/color"
	"image/jpeg"
	_ "image/png"
	"math"
	"strconv"
	"strings"
	"sync"
)

func validSmallJPEG(b []byte) bool {
	if len(b) < 4 || len(b) > maxCoverBytes {
		return false
	}
	cfg, err := jpeg.DecodeConfig(bytes.NewReader(b))
	return err == nil && cfg.Width >= 1 && cfg.Width <= maxCoverSide && cfg.Height >= 1 && cfg.Height <= maxCoverSide
}

// RealCover returns a freshly encoded small JPEG, never the source bytes or
// source metadata. The caller has already verified which deck owns the image.
func RealCover(data []byte, contentType string) []byte {
	if len(data) == 0 || len(data) > 1<<20 {
		return nil
	}
	info, format, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || (format != "png" && format != "jpeg") || "image/"+format != contentType ||
		info.Width < 1 || info.Height < 1 || info.Width > 2048 || info.Height > 2048 {
		return nil
	}
	src, decoded, err := image.Decode(bytes.NewReader(data))
	if err != nil || decoded != format || src.Bounds().Dx() != info.Width || src.Bounds().Dy() != info.Height {
		return nil
	}
	return smallJPEG(src, targetCoverBytes)
}

func resizeCover(src image.Image, limit int) image.Image {
	rect := src.Bounds()
	long := max(rect.Dx(), rect.Dy())
	if long <= limit {
		return src
	}
	w := max(1, rect.Dx()*limit/long)
	h := max(1, rect.Dy()*limit/long)
	dst := image.NewRGBA(image.Rect(0, 0, w, h))
	// Box averaging keeps small type legible and visits no more than the
	// bounded original image once. Transparent pixels composite onto black.
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			var r, g, b, n uint64
			for sy := y * rect.Dy() / h; sy < (y+1)*rect.Dy()/h; sy++ {
				for sx := x * rect.Dx() / w; sx < (x+1)*rect.Dx()/w; sx++ {
					pr, pg, pb, _ := src.At(rect.Min.X+sx, rect.Min.Y+sy).RGBA()
					r, g, b, n = r+uint64(pr), g+uint64(pg), b+uint64(pb), n+1
				}
			}
			dst.SetRGBA(x, y, color.RGBA{R: uint8((r / n) >> 8), G: uint8((g / n) >> 8), B: uint8((b / n) >> 8), A: 255})
		}
	}
	return dst
}

func smallJPEG(src image.Image, budget int) []byte {
	previous := 0
	for _, side := range []int{maxCoverSide, 128, 96, 72} {
		actual := min(side, max(src.Bounds().Dx(), src.Bounds().Dy()))
		if actual == previous {
			continue
		}
		previous = actual
		img := resizeCover(src, side)
		for _, quality := range []int{84, 70, 56, 42} {
			var out bytes.Buffer
			if jpeg.Encode(&out, img, &jpeg.Options{Quality: quality}) == nil &&
				out.Len() <= budget && validSmallJPEG(out.Bytes()) {
				return out.Bytes()
			}
		}
	}
	return nil
}

func fitEncodedCover(data []byte, budget int) []byte {
	if !validSmallJPEG(data) {
		return nil
	}
	if len(data) <= budget {
		return data
	}
	img, err := jpeg.Decode(bytes.NewReader(data))
	if err != nil {
		return nil
	}
	return smallJPEG(img, budget)
}

type swatch struct{ h, s, l float64 }

type coverPalette struct {
	first, center, last swatch
	angle               float64
}

// Original wheel for the keys without a previously approved photo reference.
var camelotHues = [...]float64{153, 137, 97, 53, 30, 12, 347, 311, 278, 250, 207, 182}

// Approximate visual references already used by Studio's key badges.
// These are design colors, not native deck RGB or keyboard-derived hues.
var referenceCoverInk = map[string]color.RGBA{
	"2A":  {0x63, 0xdc, 0xcb, 0xff},
	"3A":  {0xb6, 0xe8, 0x5c, 0xff},
	"3B":  {0x9a, 0xe7, 0x54, 0xff},
	"5A":  {0xff, 0xbb, 0x92, 0xff},
	"5B":  {0xff, 0x9a, 0x55, 0xff},
	"8A":  {0xcb, 0xad, 0xf4, 0xff},
	"10A": {0x7f, 0xcb, 0xff, 0xff},
	"10B": {0x8b, 0xa8, 0xff, 0xff},
}

func coverIndex(raw string) (string, int) {
	if len(raw) > 8 {
		return "", 0
	}
	key := strings.ToUpper(strings.TrimSpace(raw))
	if len(key) != 2 && len(key) != 3 {
		return "", 0
	}
	mode := key[len(key)-1]
	num := key[:len(key)-1]
	n, err := strconv.Atoi(num)
	if err != nil || n < 1 || n > 12 || num != strconv.Itoa(n) || mode != 'A' && mode != 'B' {
		return "", 0
	}
	id := 2*(n-1) + 1
	if mode == 'B' {
		id++
	}
	return key, id
}

// CamelotCoverKey accepts only the existing bounded Camelot vocabulary.
func CamelotCoverKey(raw string) string {
	key, _ := coverIndex(raw)
	return key
}

func referenceSwatch(c color.RGBA) swatch {
	r, g, b := float64(c.R)/255, float64(c.G)/255, float64(c.B)/255
	hi, lo := max(r, g, b), min(r, g, b)
	chroma, l := hi-lo, (hi+lo)/2
	if chroma == 0 {
		return swatch{0, 0, l * 100}
	}
	var sector float64
	switch hi {
	case r:
		sector = (g - b) / chroma
	case g:
		sector = 2 + (b-r)/chroma
	default:
		sector = 4 + (r-g)/chroma
	}
	h := math.Mod(sector*60+360, 360)
	return swatch{h, 100 * chroma / (1 - math.Abs(2*l-1)), l * 100}
}

func paletteFor(raw string) coverPalette {
	key, id := coverIndex(raw)
	if id == 0 {
		return coverPalette{swatch{0, 0, 65}, swatch{0, 0, 38}, swatch{0, 0, 18}, 135}
	}
	h := camelotHues[(id-1)/2]
	first, colorHue, shadeHue := swatch{h + 12, 68, 79}, h, h-14
	if id%2 == 0 {
		first = swatch{h + 12, 94, 69}
	}
	if ink, ok := referenceCoverInk[key]; ok {
		first = referenceSwatch(ink)
		colorHue, shadeHue = first.h, first.h
	}
	if id%2 == 0 {
		return coverPalette{first, swatch{colorHue, 85, 53}, swatch{shadeHue, 78, 22}, 124}
	}
	return coverPalette{first, swatch{colorHue, 66, 51}, swatch{shadeHue, 52, 24}, 153}
}

func (s swatch) rgb() color.RGBA {
	h := math.Mod(math.Mod(s.h, 360)+360, 360) / 60
	sat, light := s.s/100, s.l/100
	c := (1 - math.Abs(2*light-1)) * sat
	x := c * (1 - math.Abs(math.Mod(h, 2)-1))
	m := light - c/2
	var r, g, b float64
	switch int(h) {
	case 0:
		r, g = c, x
	case 1:
		r, g = x, c
	case 2:
		g, b = c, x
	case 3:
		g, b = x, c
	case 4:
		r, b = x, c
	case 5:
		r, b = c, x
	}
	return color.RGBA{R: uint8(math.Round((r + m) * 255)), G: uint8(math.Round((g + m) * 255)), B: uint8(math.Round((b + m) * 255)), A: 255}
}

func mix(a, b color.RGBA, t float64) color.RGBA {
	t = min(1, max(0, t))
	blend := func(x, y uint8) uint8 { return uint8(math.Round(float64(x)*(1-t) + float64(y)*t)) }
	return color.RGBA{R: blend(a.R, b.R), G: blend(a.G, b.G), B: blend(a.B, b.B), A: 255}
}

func coverStroke(distance, halfWidth float64) float64 {
	return min(1, max(0, halfWidth+0.5-distance))
}

// coverMarks uses coordinates on the 128px raster. The sparse grid, ascending
// slash and registration mark survive downsampling to NY27's 40px thumbnail.
func coverMarks(x, y float64) (grid, bright float64) {
	gridX := math.Abs(math.Remainder(x-8, 28))
	gridY := math.Abs(math.Remainder(y-12, 28))
	grid = 0.28 * coverStroke(min(gridX, gridY), 1.1)

	const slashLength = 1.11803398875 // sqrt(1 + 0.5²)
	slash := 0.65 * coverStroke(math.Abs(y+0.5*x-107)/slashLength, 1.65)
	dx, dy := math.Abs(x-92), math.Abs(y-40)
	vertical := min(coverStroke(dx, 1.45), coverStroke(dy, 8.25))
	horizontal := min(coverStroke(dx, 8.25), coverStroke(dy, 1.45))
	return grid, max(slash, 0.94*max(vertical, horizontal))
}

// 4 KiB keeps two canonical pictures intact even when both metadata strings
// occupy their worst-case JSON-escaped space. The existing NY27 wire budget
// can downsize real artwork if needed, but need not re-encode either preset.
const generatedCoverBytes = 4 << 10

var generatedCovers [25]struct {
	once sync.Once
	jpeg []byte
}

// GeneratedCover is the one fixed JPEG per normalized Camelot key shared
// by the local Engine interface and the NY27 publisher. Unknown is neutral.
// The cache is bounded to 24 keys and one neutral image; callers own the copy.
func GeneratedCover(key string) []byte {
	canonical, id := coverIndex(key)
	entry := &generatedCovers[id]
	entry.once.Do(func() { entry.jpeg = paintGeneratedCover(paletteFor(canonical)) })
	return bytes.Clone(entry.jpeg)
}

func paintGeneratedCover(pal coverPalette) []byte {
	const size = 128
	first, mid, last := pal.first.rgb(), pal.center.rgb(), pal.last.rgb()
	angle := (pal.angle - 90) * math.Pi / 180
	dx, dy := math.Cos(angle), math.Sin(angle)
	span := math.Abs(dx) + math.Abs(dy)
	img := image.NewRGBA(image.Rect(0, 0, size, size))
	for y := 0; y < size; y++ {
		for x := 0; x < size; x++ {
			xv, yv := float64(x)/size, float64(y)/size
			t := 0.5 + ((xv-0.5)*dx+(yv-0.5)*dy)/span
			var pix color.RGBA
			if t <= 0.48 {
				pix = mix(first, mid, t/0.48)
			} else {
				pix = mix(mid, last, (t-0.48)/0.52)
			}
			grid, ink := coverMarks(float64(x)+0.5, float64(y)+0.5)
			img.SetRGBA(x, y, mix(mix(pix, last, grid), first, ink))
		}
	}
	return smallJPEG(img, generatedCoverBytes)
}
