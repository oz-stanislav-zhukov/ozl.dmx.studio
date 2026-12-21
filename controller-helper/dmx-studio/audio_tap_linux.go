//go:build linux

package dmxstudio

import (
	"strings"
	"time"

	"github.com/Cd1s/EngineX-OS/docs/mods/src/audiotap"
)

// The console reads the Engine master tap. Other builds (the browser stage)
// feed samples themselves and have no loop.
func (f *Feature) audioLoop() {
	defer close(f.audioDone)
	var reader *audiotap.Tap4Reader
	defer func() {
		if reader != nil {
			reader.Close()
		}
	}()
	var dsp audioDSP
	var lastAttempt, lastRead time.Time
	var generation uint64
	buffer := make([]float32, 4096*4)
	tick := time.NewTicker(10 * time.Millisecond)
	defer tick.Stop()
	for {
		select {
		case <-f.stop:
			return
		case <-tick.C:
		}
		f.audio.mu.Lock()
		settings, current := f.audio.settings, f.audio.generation
		f.audio.mu.Unlock()
		enabled := settings.Mode == "audio" || settings.Mode == "hybrid"
		if current != generation {
			dsp = audioDSP{}
			generation = current
			lastAttempt = time.Time{}
			if reader != nil {
				reader.Close()
				reader = nil
			}
		}
		if !enabled {
			if reader != nil {
				reader.Close()
				reader = nil
			}
			continue
		}
		failure := func(state, msg string) {
			f.audio.publish(audioSnapshot{Enabled: true, State: state, Error: msg, Source: "Engine master tap", DBFS: -120, AgeMS: -1}, time.Time{}, generation)
		}
		if reader == nil {
			if time.Since(lastAttempt) < time.Second {
				continue
			}
			lastAttempt = time.Now()
			var err error
			reader, err = audiotap.OpenTap4("")
			if err == nil {
				status := reader.Status()
				if !status.WriterAlive {
					err = fmtAudioError("Engine audio writer is offline")
				} else {
					err = reader.TryArm()
				}
			}
			if err != nil {
				if reader != nil {
					reader.Close()
					reader = nil
				}
				state := "unavailable"
				if strings.Contains(err.Error(), "busy") || strings.Contains(err.Error(), "active reader") {
					state = "busy"
				}
				failure(state, err.Error())
				continue
			}
			// A newly armed writer has no continuity with a previous reader.
			dsp = audioDSP{}
			lastRead = time.Now()
		}
		status := reader.Status()
		if !status.WriterAlive || !reader.WriterUnchanged() || status.SampleRate < 8000 || status.SampleRate > 192000 || status.ActiveChans < 2 {
			reader.Close()
			reader = nil
			failure("unavailable", "Engine master audio format/writer changed")
			continue
		}
		reader.Heartbeat()
		n := reader.ReadAvailable(buffer, 4096)
		readStatus := reader.Status()
		if !readStatus.WriterAlive || !reader.WriterUnchanged() || readStatus.SampleRate != status.SampleRate || readStatus.ActiveChans < 2 {
			reader.Close()
			reader = nil
			failure("unavailable", "Engine master audio format/writer changed")
			continue
		}
		if readStatus.Overruns != status.Overruns {
			// A gap cannot carry smoothing, catch-up pulses or confidence past it.
			dsp = audioDSP{}
			lastRead = time.Now()
			failure("stale", "Engine master audio ring skipped samples")
			continue
		}
		if n > 0 {
			if f.sound.wanted(time.Now()) {
				f.sound.push(buffer, n, status.SampleRate)
			}
			f.audio.publish(dsp.process(buffer, n, status.SampleRate, settings), time.Now(), generation)
			lastRead = time.Now()
		} else if time.Since(lastRead) > 350*time.Millisecond {
			reader.Close()
			reader = nil
			failure("stale", "Engine audio samples stopped")
		}
	}
}
