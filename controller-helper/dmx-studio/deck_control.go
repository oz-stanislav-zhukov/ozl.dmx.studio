package dmxstudio

import (
	"bytes"
	"encoding/json"
	"math"
	"net/http"
	"sync"
	"time"

	"github.com/Cd1s/EngineX-OS/docs/mods/src/modkit"
)

// Deck control from Studio (2026-12-19). Only explicit owner actions from
// the Studio panel reach here; nothing in the light show calls it.
//
// The console's own panel map (NH10_Controller_Assignments.qml):
//
//	Play         note 10 on MIDI channel 2 (left deck) / 3 (right deck)
//	Crossfader   CC 14 on channel 15
//	Channel fader CC 14 on channel 0 / 1
//
// Seek has no panel message; the installed MIDI Mapper mod's bridge writes
// Track/SetSongPosition (its loopback "remote-seek" action, ozl build).
const (
	panelPlayNote   = 10
	panelFaderCC    = 14
	panelGlobalChan = 15
	mapperAction    = "http://127.0.0.1:17838/action"
	mapperHost      = "127.0.0.1:17838"
)

type panelMIDI interface {
	Note(ch, note, velocity int) error
	CC(ch, cc, value int) error
	Listen(stop <-chan struct{}, cc func(ch, param, value int))
	Close() error
}

type faderReading struct {
	value float64
	at    time.Time
	ok    bool
}

type deckControl struct {
	mu       sync.Mutex
	midi     panelMIDI
	err      string
	physical [3]faderReading // crossfader, channel 1, channel 2: the panel's last report
	sent     [3]faderReading // last value sent from Studio
	seekErr  string
	opened   bool
	client   *http.Client
}

// panelSlot maps a panel controller message to crossfader / channel 1 / 2.
func panelSlot(ch, cc int) int {
	if cc != panelFaderCC {
		return -1
	}
	switch ch {
	case panelGlobalChan:
		return 0
	case 0, 1:
		return ch + 1
	}
	return -1
}

func (d *deckControl) open(stop <-chan struct{}) {
	d.mu.Lock()
	if d.opened {
		d.mu.Unlock()
		return
	}
	d.opened = true
	d.client = &http.Client{Timeout: 1500 * time.Millisecond}
	m, err := openPanelMIDI()
	if err != nil {
		// Engine opens its panel ports some time after boot: try again.
		d.err = err.Error()
		d.opened = false
		d.mu.Unlock()
		go func() {
			select {
			case <-stop:
			case <-time.After(5 * time.Second):
				d.open(stop)
			}
		}()
		return
	}
	d.midi = m
	d.err = ""
	d.mu.Unlock()
	go m.Listen(stop, func(ch, cc, value int) {
		if i := panelSlot(ch, cc); i >= 0 && value >= 0 && value <= 127 {
			d.mu.Lock()
			d.physical[i] = faderReading{float64(value) / 127, time.Now(), true}
			d.mu.Unlock()
		}
	})
}

func readingJSON(r faderReading) any {
	if !r.ok {
		return nil
	}
	return map[string]any{"value": math.Round(r.value*1000) / 1000, "ageMs": time.Since(r.at).Milliseconds()}
}

func (d *deckControl) status() map[string]any {
	d.mu.Lock()
	defer d.mu.Unlock()
	names := [3]string{"crossfader", "volume1", "volume2"}
	phys, sent := map[string]any{}, map[string]any{}
	for i, n := range names {
		phys[n], sent[n] = readingJSON(d.physical[i]), readingJSON(d.sent[i])
	}
	return map[string]any{"available": d.midi != nil, "error": d.err, "seekError": d.seekErr, "physical": phys, "sent": sent}
}

// deckControlAction: {"action":"deck-control","op":"play|crossfader|volume|seek","deck":1|2,"value":0..1}
func (f *Feature) deckControlAction(req map[string]any) (any, error) {
	d := &f.deckCtl
	op, _ := req["op"].(string)
	deck := 0
	if op != "crossfader" {
		n, ok := modkit.Int(req["deck"])
		if !ok || n < 1 || n > 2 {
			return nil, modkit.Bad("deck must be 1 or 2")
		}
		deck = int(n)
	}
	value := 0.0
	if op != "play" {
		v, ok := modkit.Float(req["value"])
		if !ok || math.IsNaN(v) || v < 0 || v > 1 {
			return nil, modkit.Bad("value must be 0..1")
		}
		value = v
	}
	if op == "seek" {
		return d.seek(deck, value)
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.midi == nil {
		return nil, modkit.Bad("deck control unavailable: %s", d.err)
	}
	var err error
	switch op {
	case "play":
		// Press and release the deck's Play button.
		ch := deck + 1
		if err = d.midi.Note(ch, panelPlayNote, 127); err == nil {
			time.Sleep(30 * time.Millisecond)
			err = d.midi.Note(ch, panelPlayNote, 0)
		}
	case "crossfader", "volume":
		slot, ch := 0, panelGlobalChan
		if op == "volume" {
			slot, ch = deck, deck-1
		}
		v := int(math.Round(value * 127))
		if err = d.midi.CC(ch, panelFaderCC, v); err == nil {
			d.sent[slot] = faderReading{float64(v) / 127, time.Now(), true}
		}
	default:
		return nil, modkit.Bad("unknown deck-control op")
	}
	if err != nil {
		return nil, err
	}
	return map[string]any{"ok": true}, nil
}

func (d *deckControl) seek(deck int, pos float64) (any, error) {
	body, _ := json.Marshal(map[string]any{"action": "remote-seek", "deck": deck, "pos": pos})
	req, _ := http.NewRequest(http.MethodPost, mapperAction, bytes.NewReader(body))
	req.Host = mapperHost
	req.Header.Set("Content-Type", "application/json")
	client := d.client
	if client == nil {
		client = &http.Client{Timeout: 1500 * time.Millisecond}
	}
	resp, err := client.Do(req)
	d.mu.Lock()
	defer d.mu.Unlock()
	if err != nil {
		d.seekErr = "MIDI Mapper not reachable"
		return nil, modkit.Bad("%s", d.seekErr)
	}
	defer resp.Body.Close()
	var out map[string]any
	_ = json.NewDecoder(http.MaxBytesReader(nil, resp.Body, 4096)).Decode(&out)
	if resp.StatusCode != http.StatusOK || out["queued"] != true {
		d.seekErr = "MIDI Mapper does not accept seek (needs the ozl build)"
		return nil, modkit.Bad("%s", d.seekErr)
	}
	d.seekErr = ""
	if out["enabled"] != true {
		d.seekErr = "MIDI Mapper is disabled: enable it in Mod Hub for seek"
	}
	return map[string]any{"ok": true, "mapper": out}, nil
}
