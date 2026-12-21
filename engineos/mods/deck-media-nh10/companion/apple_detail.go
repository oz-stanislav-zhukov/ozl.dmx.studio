package main

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"io"
	"math"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"ozl.deck-media/nativewave"
)

const decoder = "/data/enginex/bundle/bin/enginex-avdec"
const sampleHz = 16000
const binHz = 100

var appleTemp = regexp.MustCompile("^[a-fA-F0-9]{4}(-[a-fA-F0-9]{4}){3}_[a-f0-9]{40}[.]mp4[.]mp4$")

// Only consider active Engine temp copies, never downloads or a caller-supplied
// path. Require a single matching AAC stream at the deck's precise duration.
func activeAAC(ctx context.Context, ms float64) (string, os.FileInfo) {
	const dir = "/media/az01-internal/inMusicTempFiles"
	entries, err := os.ReadDir(dir)
	if err != nil {
		return "", nil
	}
	var path string
	var info os.FileInfo
	count := 0
	for _, e := range entries {
		if !appleTemp.MatchString(e.Name()) || !e.Type().IsRegular() {
			continue
		}
		count++
		if count > 4 {
			return "", nil
		}
		fi, err := e.Info()
		if err != nil || fi.Size() < 1024 || fi.Size() > 128<<20 {
			continue
		}
		name := filepath.Join(dir, e.Name())
		b, err := exec.CommandContext(ctx, decoder, "--probe", name).Output()
		if err != nil {
			return "", nil
		}
		if !matchingAAC(string(b), ms) {
			continue
		}
		if path != "" {
			return "", nil
		}
		path, info = name, fi
	}
	return path, info
}

func matchingAAC(probe string, ms float64) bool {
	var aac bool
	var secs float64
	for _, line := range strings.Split(probe, "\n") {
		if line == "codec=aac" {
			aac = true
		}
		if v, ok := strings.CutPrefix(line, "duration_s="); ok {
			secs, _ = strconv.ParseFloat(v, 64)
		}
	}
	return aac && secs > 0 && math.Abs(secs*1000-ms) <= 1.5
}

// Stream mono float32 in bounded blocks. Same split frequencies and peak
// normalization as Studio's MP3 detail. No PCM is stored or sent to the PC.
func streamBands(r io.Reader, ms, tolerance float64, current func() bool, progress func(float64)) []byte {
	if !(ms >= 1000 && ms <= 7200000) { // up to two hours: the owner plays one-hour mixes
		return nil
	}
	n := int(math.Ceil(ms * binHz / 1000))
	peaks := make([][3]float32, n)
	var top [3]float32
	coef := func(hz float64) float32 { return float32(1 - math.Exp(-2*math.Pi*hz/sampleHz)) }
	low, high := coef(200), coef(2500)
	var a, b, c, d float32
	var buf [32768]byte
	samples := 0
	for {
		size, err := io.ReadFull(r, buf[:])
		if size%4 != 0 || !current() {
			return nil
		}
		progress(float64(samples) * 100000 / sampleHz / ms)
		for j := 0; j < size; j += 4 {
			x := math.Float32frombits(binary.LittleEndian.Uint32(buf[j:]))
			if !(x >= -8 && x <= 8) {
				return nil
			}
			a += low * (x - a)
			b += low * (a - b)
			c += high * (x - c)
			d += high * (c - d)
			i := samples / (sampleHz / binHz)
			samples++
			if i >= n+int(tolerance)/10+2 {
				return nil
			}
			if i >= n {
				continue
			}
			for k, v := range [3]float32{b, d - b, x - d} {
				if v < 0 {
					v = -v
				}
				if v > peaks[i][k] {
					peaks[i][k] = v
				}
				if v > top[k] {
					top[k] = v
				}
			}
		}
		if err == io.EOF || err == io.ErrUnexpectedEOF {
			break
		}
		if err != nil {
			return nil
		}
	}
	if math.Abs(float64(samples)*1000/sampleHz-ms) > tolerance || top == [3]float32{} {
		return nil
	}
	out := make([]byte, n*3)
	for i, p := range peaks {
		for k, v := range p {
			if top[k] > 0 {
				out[i*3+k] = byte(math.Round(float64(v/top[k]) * 255))
			}
		}
	}
	return out
}

// The exact file the saved-overview proof matched, unchanged since then.
func provenFile(audio nativewave.AudioFile) (string, os.FileInfo) {
	info, err := os.Lstat(audio.Path)
	if err != nil || !info.Mode().IsRegular() || audioTypes[strings.ToLower(filepath.Ext(audio.Path))] == "" ||
		info.Size() != audio.Size || info.Size() > maxAudioBytes || !info.ModTime().Equal(audio.ModTime) {
		return "", nil
	}
	return audio.Path, info
}

func decodeActive(ctx context.Context, audio nativewave.AudioFile, ms float64, current func() bool, progress func(float64)) []byte {
	// A long mix takes the low-priority decoder minutes (owner's 24-minute
	// set failed at 40 s): about half the track's length, at least 40 s.
	ctx, stop := context.WithTimeout(ctx, max(40*time.Second, time.Duration(ms/2)*time.Millisecond))
	defer stop()
	var name string
	var before os.FileInfo
	tolerance := 80.0
	if audio.Path != "" {
		name, before = provenFile(audio)
		tolerance = 250 // a library duration may be rounded
	} else {
		name, before = activeAAC(ctx, ms)
	}
	if name == "" || !current() {
		return nil
	}
	cmd := exec.CommandContext(ctx, decoder, name, strconv.Itoa(sampleHz))
	pipe, err := cmd.StdoutPipe()
	if err != nil || cmd.Start() != nil {
		return nil
	}
	_ = exec.CommandContext(ctx, "/bin/renice", "15", "-p", strconv.Itoa(cmd.Process.Pid)).Run()
	data := streamBands(pipe, ms, tolerance, current, progress)
	if data == nil {
		stop()
	}
	if cmd.Wait() != nil || data == nil {
		return nil
	}
	after, err := os.Lstat(name)
	if err != nil || !os.SameFile(before, after) || before.Size() != after.Size() || !before.ModTime().Equal(after.ModTime()) {
		return nil
	}
	return data
}

const askedFor = 10 * time.Second // Studio keeps asking while it shows the deck

// The detailed wave of the loaded track. A stream is analysed by itself, a
// track from the library only once Studio asks: nothing is downloaded for it.
func (s *store) detailAsset(deck int, generation string, now time.Time) (code int, body []byte) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if deck < 1 || deck > len(s.decks) {
		return http.StatusNotFound, nil
	}
	r := &s.decks[deck-1]
	if !fresh(r, now) || r.Generation != generation || r.wave.track == nil || !r.apple && r.wave.audio.Path == "" {
		return http.StatusNotFound, nil
	}
	r.wave.asked = now
	switch {
	case len(r.wave.detail) > 0:
		return http.StatusOK, r.wave.detail
	case r.wave.streamDone:
		return http.StatusUnprocessableEntity, []byte(`{"phase":"failed"}`)
	}
	return http.StatusAccepted, []byte(`{"percent":` + strconv.Itoa(int(math.Max(0, math.Min(99, r.wave.percent)))) + `}`)
}

// One low-priority decoder for both decks, separate from the database worker.
func (s *store) appleWorker(ctx context.Context) {
	tick := time.NewTicker(500 * time.Millisecond)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
		for i := range s.decks {
			s.mu.Lock()
			r := &s.decks[i]
			now := time.Now()
			if !fresh(r, now) || !r.apple && (r.wave.audio.Path == "" || now.Sub(r.wave.asked) > askedFor) || r.wave.track == nil || r.wave.streamDone || now.Sub(r.wave.firstProven) < time.Second || now.Before(r.wave.retryStream) {
				s.mu.Unlock()
				continue
			}
			id, track, apple := r.deckMedia, r.wave.track, r.apple
			var audio nativewave.AudioFile
			if !apple {
				audio = r.wave.audio
			}
			s.mu.Unlock()
			valid := func() bool {
				return fresh(r, time.Now()) && r.Generation == id.Generation && r.wave.track == track && r.apple == apple
			}
			current := func() bool { s.mu.Lock(); defer s.mu.Unlock(); return valid() }
			bands := decodeActive(ctx, audio, id.Duration, current, func(percent float64) {
				s.mu.Lock()
				defer s.mu.Unlock()
				if valid() {
					r.wave.percent = percent
				}
			})
			var body []byte
			if len(bands) > 0 {
				body, _ = json.Marshal(nativeOverviewV1{Version: 1, Deck: id.Deck, SourceID: id.SourceID, Generation: id.Generation, Kind: "native-overview", DurationMS: id.Duration, CoverageMS: id.Duration, BinsPerSecond: float64(len(bands)/3) * 1000 / id.Duration, Encoding: "uint8", Bands: bands})
			}
			s.mu.Lock()
			if valid() {
				r.wave.streamAttempts++
				r.wave.streamDone = len(body) > 0 || r.wave.streamAttempts >= 4
				r.wave.retryStream = time.Now().Add(time.Duration(1<<r.wave.streamAttempts) * time.Second)
				r.wave.detail = body
			}
			s.mu.Unlock()
		}
	}
}
