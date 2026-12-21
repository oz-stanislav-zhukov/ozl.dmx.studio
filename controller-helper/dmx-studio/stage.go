package dmxstudio

import (
	"encoding/json"
	"math"
	"time"
)

// Stage runs the console's show engine without the console (owner's request
// 2026-12-21: the NY27 /stage page must light up exactly as the Numark
// would). The page feeds the samples it plays, the track clock and the
// track's overview; the same director, looks and fixtures turn them into the
// same DMX frame. Nothing here opens a device or sends a frame anywhere.
type Stage struct {
	f      *Feature
	dsp    audioDSP
	buffer []float32
}

// NewStage takes a show configuration as the helper keeps it (show.json).
func NewStage(config []byte) (*Stage, error) {
	f, err := NewFeature("")
	if err != nil {
		return nil, err
	}
	s := &Stage{f: f}
	if err := s.Configure(config); err != nil {
		return nil, err
	}
	return s, nil
}

// Configure replaces the show; devices in it are ignored.
func (s *Stage) Configure(config []byte) error {
	var raw map[string]any
	if err := json.Unmarshal(config, &raw); err != nil {
		return err
	}
	raw["outputs"], raw["smokeArmed"] = []any{}, false
	c, err := s.f.Validated(raw)
	if err != nil {
		return err
	}
	s.f.Config = c
	s.f.customProfiles, _ = parseProfiles(c["customProfiles"])
	s.f.audio.configure(studioRenderConfig(c))
	s.f.manual.clear(true)
	s.f.perf = newShowEngine()
	// The show behaves as with output running: opt-ins only act then.
	s.f.Running = true
	return nil
}

// Push analyses interleaved stereo samples, as the master tap would.
func (s *Stage) Push(stereo []float32, rate int) {
	frames := len(stereo) / 2
	if frames == 0 || rate < 8000 || rate > 192000 {
		return
	}
	if cap(s.buffer) < frames*4 {
		s.buffer = make([]float32, frames*4)
	}
	buf := s.buffer[:frames*4]
	for i := 0; i < frames; i++ {
		buf[i*4], buf[i*4+1] = stereo[i*2], stereo[i*2+1]
	}
	a := s.f.audio
	a.mu.Lock()
	settings, generation := a.settings, a.generation
	a.mu.Unlock()
	if settings.Mode != "audio" && settings.Mode != "hybrid" {
		return
	}
	a.publish(s.dsp.process(buf, frames, uint32(rate), settings), time.Now(), generation)
}

// Clock tells where deck 1 is, as Engine's telemetry would.
func (s *Stage) Clock(beat, bpm, positionMS float64, playing bool) {
	if math.IsNaN(beat) || math.IsNaN(bpm) || math.IsNaN(positionMS) {
		return
	}
	// A local Engine deck, so everything that waits for a real deck clock
	// (the Spider drop drive among them) runs as on the console.
	now := s.f.now()
	s.f.clock.update(now, now, s.f.Config["bpm"].(float64), clockSample{deck: 1, sourceOrigin: "local", sourceID: "stage", playing: playing, beat: beat, bpm: bpm, position: positionMS})
	s.f.lastExternalClock = now
	s.f.decks = []deckSnapshot{{Deck: 1, Master: true, Lead: true, Playing: playing, BPM: bpm, CurrentBPM: bpm, Beat: beat, PositionMS: positionMS}}
	s.f.decksAt = time.Now()
}

// Overview gives the whole track as Engine's overview bands: three bytes
// (low, mid, high) per bin, binsPerSec bins a second.
func (s *Stage) Overview(bands []byte, binsPerSec float64) {
	rank := overviewRanks(bands, binsPerSec)
	h := &s.f.overview
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.tracks == nil {
		h.tracks = map[int]overviewTrack{}
	}
	if rank == nil {
		delete(h.tracks, 1)
		return
	}
	h.tracks[1] = overviewTrack{"stage", binsPerSec, rank}
}

// Frame renders universe 1 now.
func (s *Stage) Frame() []byte {
	now := s.f.now()
	frames := s.f.Render(now)
	// The page shows this frame as the console would send it: count it as
	// transmitted, like the output loop does.
	patch, _ := objects(s.f.Config["patch"])
	s.f.lastOutputFrames, s.f.lastOutputAt, s.f.lastOutputSignature = frames, now, patchSignature(patch)
	out := make([]byte, 512)
	copy(out, frames[1])
	return out
}

// Stage name of the director now: idle, break, groove, build or drop.
func (s *Stage) Section() string { return s.f.perf.directorState.Stage }

// Senses are the live readings next to their thresholds, as Studio shows them.
func (s *Stage) Senses() string {
	out, _ := json.Marshal(map[string]any{"senses": s.f.perf.senses, "rank": s.f.overviewRank(time.Now())})
	return string(out)
}
