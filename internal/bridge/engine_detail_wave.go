package bridge

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"math"
	"mime"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/hajimehoshi/go-mp3"
)

// Detailed deck waveform (Studio 0.6.30). Engine stores only a coarse
// overview; the deck screen computes its scrolling wave from the audio. Deck
// Media 0.2.12 serves the exact proven track file; the PC decodes it here so
// the console only reads a file. Low / mid / high peaks at detailBinsPerSec.
const (
	detailBinsPerSec = 100.0
	maxAudioBytes    = 256 << 20
	detailCacheSize  = 4
	// Owner 2026-12-19: an unthrottled track download filled the link to the
	// console and starved deck status (titles vanished). 1 MiB/s = 8 Mbit/s
	// (owner asked for faster after 512 KiB/s).
	detailDownloadRate = 1 << 20
	detailRetryAfter   = 20 * time.Second
)

type detailCache struct {
	mu      sync.Mutex
	compute sync.Mutex // one track at a time
	entries []detailEntry
}

type detailEntry struct {
	key  string
	body []byte
}

var detailWaves detailCache

// Progress of the detailed wave per deck generation, for the lane label:
// queued -> download n% -> analyze n% -> ready.
type detailProgress struct {
	Phase   string  `json:"phase"`
	Percent float64 `json:"percent"`
	at      time.Time
}

var detailState = struct {
	sync.Mutex
	m    map[string]detailProgress
	stop map[string]context.CancelFunc
}{m: map[string]detailProgress{}, stop: map[string]context.CancelFunc{}}

// cancelDetail stops the PC download/analysis of one deck track at the
// owner's click; that track stays canceled (no retry) until another loads.
func cancelDetail(key string) {
	detailState.Lock()
	stop := detailState.stop[key]
	delete(detailState.stop, key)
	detailState.Unlock()
	if stop != nil {
		stop()
	}
	setDetailProgress(key, "canceled", 0)
}

func setDetailProgress(key, phase string, percent float64) {
	detailState.Lock()
	defer detailState.Unlock()
	if phase == "" {
		delete(detailState.m, key)
		return
	}
	if v, ok := detailState.m[key]; ok && v.Phase == "canceled" && (phase == "download" || phase == "analyze") {
		return // the stopped job's last progress must not undo the cancel
	}
	detailState.m[key] = detailProgress{phase, math.Round(math.Max(0, math.Min(100, percent))), time.Now()}
	if len(detailState.m) > 16 {
		for k := range detailState.m {
			if k != key {
				delete(detailState.m, k)
				break
			}
		}
	}
}

// serveDetailProgress answers at once and starts the background build of the
// detailed wave when needed; the browser never holds a request open for it.
func serveDetailProgress(w http.ResponseWriter, r *http.Request, media *mediaRelay, spec mediaRequest) {
	at, track, ok := media.assetSource(mediaRequest{spec.deck, spec.generation, "waveform"})
	if !ok || media.client == nil {
		http.NotFound(w, r)
		return
	}
	key := detailKey(spec, track)
	p := detailProgress{Phase: "ready", Percent: 100}
	if detailWaves.get(key) == nil {
		p = ensureDetail(media, at, spec, track, key)
	}
	body, _ := json.Marshal(p)
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Content-Length", strconv.Itoa(len(body)))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(body)
}

// serveDetailCancel: POST .../cancel stops that track's PC analysis.
func serveDetailCancel(w http.ResponseWriter, r *http.Request, media *mediaRelay, spec mediaRequest) {
	_, track, ok := media.assetSource(mediaRequest{spec.deck, spec.generation, "waveform"})
	if !ok {
		http.NotFound(w, r)
		return
	}
	cancelDetail(detailKey(spec, track))
	w.WriteHeader(http.StatusNoContent)
}

func detailKey(spec mediaRequest, track mediaTrack) string {
	return strconv.Itoa(spec.deck) + "/" + spec.generation + "/" + track.SourceID
}

func ensureDetail(media *mediaRelay, at mediaLocation, spec mediaRequest, track mediaTrack, key string) detailProgress {
	detailState.Lock()
	if v, ok := detailState.m[key]; ok && (v.Phase != "failed" || time.Since(v.at) < detailRetryAfter) {
		// "canceled" stays too: the owner stopped this track.
		detailState.Unlock()
		return v
	}
	detailState.Unlock()
	if body := loadDiskWave(spec, track); body != nil {
		detailWaves.put(key, body)
		return detailProgress{Phase: "ready", Percent: 100}
	}
	setDetailProgress(key, "queued", 0)
	ctx, stop := context.WithCancel(context.Background())
	detailState.Lock()
	detailState.stop[key] = stop
	detailState.Unlock()
	go func() {
		defer func() {
			stop()
			detailState.Lock()
			delete(detailState.stop, key)
			detailState.Unlock()
		}()
		detailWaves.compute.Lock()
		defer detailWaves.compute.Unlock()
		if ctx.Err() != nil {
			return // canceled while queued
		}
		if detailWaves.get(key) != nil {
			setDetailProgress(key, "", 0)
			return
		}
		gate := mediaRequest{spec.deck, spec.generation, "waveform"}
		if active, latest, ok := media.assetSource(gate); !ok || active != at || latest.SourceID != track.SourceID {
			setDetailProgress(key, "", 0) // the deck moved on while queued
			return
		}
		body, err := buildDetailWave(ctx, media, at, spec, track, key)
		if ctx.Err() != nil {
			return // canceled: the state already says so
		}
		if err != nil {
			setDetailProgress(key, "failed", 0)
			return
		}
		detailWaves.put(key, body)
		saveDiskWave(track, body)
		setDetailProgress(key, "", 0)
	}()
	return detailProgress{Phase: "queued"}
}

type countingReader struct {
	r         io.Reader
	n, total  int64
	key       string
	phase     string
	lastShown float64
	pace      *downloadPace
}

func (c *countingReader) Read(p []byte) (int, error) {
	if len(p) > 32<<10 {
		p = p[:32<<10]
	}
	n, err := c.r.Read(p)
	c.n += int64(n)
	// Leave room on the link for deck status.
	if c.pace != nil && n > 0 {
		time.Sleep(c.pace.wait(n, time.Now()))
	}
	if c.total > 0 {
		if pct := 100 * float64(c.n) / float64(c.total); pct-c.lastShown >= 1 || err != nil {
			c.lastShown = pct
			setDetailProgress(c.key, c.phase, pct)
		}
	}
	return n, err
}

func (c *detailCache) get(key string) []byte {
	c.mu.Lock()
	defer c.mu.Unlock()
	for _, e := range c.entries {
		if e.key == key {
			return e.body
		}
	}
	return nil
}

func (c *detailCache) put(key string, body []byte) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.entries = append(c.entries, detailEntry{key, body})
	if len(c.entries) > detailCacheSize {
		c.entries = c.entries[len(c.entries)-detailCacheSize:]
	}
}

// serveDetailWave only hands out a finished wave; /progress builds it.
func serveDetailWave(w http.ResponseWriter, r *http.Request, media *mediaRelay, spec mediaRequest) {
	_, track, ok := media.assetSource(mediaRequest{spec.deck, spec.generation, "waveform"})
	body := detailWaves.get(detailKey(spec, track))
	if !ok || body == nil {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Content-Length", strconv.Itoa(len(body)))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(body)
}

func buildDetailWave(parent context.Context, media *mediaRelay, at mediaLocation, spec mediaRequest, track mediaTrack, key string) ([]byte, error) {
	ctx, cancel := context.WithTimeout(parent, 15*time.Minute) // 256 MB at the rate cap is ~9 min
	defer cancel()
	deck := strconv.Itoa(spec.deck)
	base := at.base
	// The first megabytes fill the SSH window at once whatever the pace, so
	// the file gets its own link and titles, covers and faders keep theirs.
	if media.audioLink != nil {
		if own, closeLink, err := media.audioLink(); err == nil {
			defer closeLink()
			if mediaLoopback(own) {
				base = own
			}
		}
	}
	target := strings.TrimSuffix(base, "/") + helperMediaPrefix + deck + "/" + spec.generation + "/audio"
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, target, nil)
	if err != nil {
		return nil, err
	}
	req.Host = at.host
	client := *media.client
	client.Timeout = 0 // bounded by ctx; the rate cap makes big files slow
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK || !singleHeader(resp.Header, assetDeckHeader, deck) ||
		!singleHeader(resp.Header, assetGenerationHeader, spec.generation) || resp.ContentLength > maxAudioBytes {
		return nil, errors.New("audio unavailable")
	}
	setDetailProgress(key, "download", 0)
	data, err := io.ReadAll(&countingReader{pace: newDownloadPace(media.lastReadTime, resp.ContentLength), r: io.LimitReader(resp.Body, maxAudioBytes+1), total: resp.ContentLength, key: key, phase: "download"})
	if err != nil || len(data) == 0 || len(data) > maxAudioBytes {
		return nil, errors.New("audio size")
	}
	setDetailProgress(key, "analyze", 0)
	mtype, _, _ := mime.ParseMediaType(resp.Header.Get("Content-Type"))
	var mono []float32
	var rate int
	switch mtype {
	case "audio/mpeg":
		mono, rate, err = decodeMP3(data, func(pct float64) { setDetailProgress(key, "analyze", pct) })
	case "audio/wav":
		mono, rate, err = decodeWAV(data)
	default:
		err = errors.New("unsupported audio")
	}
	if err != nil {
		return nil, err
	}
	durationMS := float64(len(mono)) / float64(rate) * 1000
	if track.DurationMS > 0 && math.Abs(durationMS-track.DurationMS) > 1500 {
		return nil, errors.New("decoded length does not match the deck track")
	}
	bands, n := detailBands(mono, rate)
	if track.DurationMS > 0 {
		// Report Engine's own track length; bins stay on the decoded time
		// axis (bin i = i/100 s), trimmed or padded silent at the end.
		durationMS = track.DurationMS
		want := int(math.Ceil(durationMS / 1000 * detailBinsPerSec))
		if want*3 <= len(bands) {
			bands = bands[:want*3]
		} else {
			bands = append(bands, make([]byte, want*3-len(bands))...)
		}
		n = want
	}
	if n < 2 || n > maxWaveBins {
		return nil, errors.New("bins")
	}
	return json.Marshal(waveV1{
		Version: 1, Deck: spec.deck, SourceID: track.SourceID, Generation: spec.generation,
		DurationMS: durationMS, BinsPerSecond: detailBinsPerSec, Encoding: "uint8",
		Bands: base64.StdEncoding.EncodeToString(bands),
	})
}

func decodeMP3(data []byte, progress func(float64)) ([]float32, int, error) {
	d, err := mp3.NewDecoder(bytes.NewReader(data))
	if err != nil {
		return nil, 0, err
	}
	var src io.Reader = d
	if progress != nil {
		src = &countingFunc{r: d, total: d.Length(), progress: progress}
	}
	pcm, err := io.ReadAll(src)
	if err != nil && len(pcm) == 0 {
		return nil, 0, err
	}
	frames := len(pcm) / 4 // 16-bit little-endian stereo
	mono := make([]float32, frames)
	for i := range mono {
		l := int16(binary.LittleEndian.Uint16(pcm[i*4:]))
		r := int16(binary.LittleEndian.Uint16(pcm[i*4+2:]))
		mono[i] = (float32(l) + float32(r)) / 65536
	}
	return mono, d.SampleRate(), nil
}

func decodeWAV(data []byte) ([]float32, int, error) {
	if len(data) < 12 || string(data[:4]) != "RIFF" || string(data[8:12]) != "WAVE" {
		return nil, 0, errors.New("not wav")
	}
	var format, channels, bits int
	var rate int
	var pcm []byte
	for p := 12; p+8 <= len(data); {
		id, size := string(data[p:p+4]), int(binary.LittleEndian.Uint32(data[p+4:]))
		body := data[p+8:]
		if size > len(body) {
			size = len(body)
		}
		switch id {
		case "fmt ":
			if size < 16 {
				return nil, 0, errors.New("fmt")
			}
			format = int(binary.LittleEndian.Uint16(body))
			channels = int(binary.LittleEndian.Uint16(body[2:]))
			rate = int(binary.LittleEndian.Uint32(body[4:]))
			bits = int(binary.LittleEndian.Uint16(body[14:]))
			if format == 0xFFFE && size >= 26 {
				format = int(binary.LittleEndian.Uint16(body[24:]))
			}
		case "data":
			pcm = body[:size]
		}
		p += 8 + size + size%2
	}
	width := bits / 8
	if channels < 1 || channels > 8 || rate < 8000 || rate > 384000 || pcm == nil || width < 1 ||
		!(format == 1 && (bits == 16 || bits == 24 || bits == 32) || format == 3 && bits == 32) {
		return nil, 0, errors.New("unsupported wav")
	}
	frame := width * channels
	mono := make([]float32, len(pcm)/frame)
	for i := range mono {
		var sum float32
		for c := 0; c < channels; c++ {
			s := pcm[i*frame+c*width:]
			switch {
			case format == 3:
				sum += math.Float32frombits(binary.LittleEndian.Uint32(s))
			case bits == 16:
				sum += float32(int16(binary.LittleEndian.Uint16(s))) / 32768
			case bits == 24:
				v := int32(s[0]) | int32(s[1])<<8 | int32(int8(s[2]))<<16
				sum += float32(v) / 8388608
			default:
				sum += float32(int32(binary.LittleEndian.Uint32(s))) / 2147483648
			}
		}
		mono[i] = sum / float32(channels)
	}
	return mono, rate, nil
}

// Low < ~200 Hz, mid ~200..2500 Hz, high above: two cascaded one-pole
// filters per split. Per bin peak of each band, normalized per track.
func detailBands(mono []float32, rate int) ([]byte, int) {
	n := int(math.Ceil(float64(len(mono)) / float64(rate) * detailBinsPerSec))
	if n < 2 {
		return nil, n
	}
	coef := func(hz float64) float32 { return float32(1 - math.Exp(-2*math.Pi*hz/float64(rate))) }
	aLow, aHigh := coef(200), coef(2500)
	var l1, l2, h1, h2 float32
	peaks := make([][3]float32, n)
	var top [3]float32
	for i, x := range mono {
		l1 += aLow * (x - l1)
		l2 += aLow * (l1 - l2)
		h1 += aHigh * (x - h1)
		h2 += aHigh * (h1 - h2)
		v := [3]float32{abs32(l2), abs32(h2 - l2), abs32(x - h2)}
		b := int(float64(i) / float64(rate) * detailBinsPerSec)
		if b >= n {
			b = n - 1
		}
		for k := range v {
			if v[k] > peaks[b][k] {
				peaks[b][k] = v[k]
			}
			if v[k] > top[k] {
				top[k] = v[k]
			}
		}
	}
	out := make([]byte, n*3)
	for b := range peaks {
		for k := 0; k < 3; k++ {
			if top[k] > 0 {
				out[b*3+k] = byte(math.Round(math.Min(1, float64(peaks[b][k]/top[k])) * 255))
			}
		}
	}
	return out, n
}

func abs32(v float32) float32 {
	if v < 0 {
		return -v
	}
	return v
}

type countingFunc struct {
	r        io.Reader
	n, total int64
	last     float64
	progress func(float64)
}

func (c *countingFunc) Read(p []byte) (int, error) {
	n, err := c.r.Read(p)
	c.n += int64(n)
	if c.total > 0 {
		if pct := 100 * float64(c.n) / float64(c.total); pct-c.last >= 1 {
			c.last = pct
			c.progress(pct)
		}
	}
	return n, err
}
