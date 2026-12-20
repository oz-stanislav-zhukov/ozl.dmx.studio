package bridge

import (
	"bytes"
	"encoding/json"
	"io"
	"math"
	"time"
)

type deckLights struct {
	Slip1          *bool    `json:"slip1,omitempty"`
	Slip2          *bool    `json:"slip2,omitempty"`
	WarningSeconds *float64 `json:"warningSeconds,omitempty"`
	PeriodMS       int      `json:"periodMs,omitempty"`
	PhaseMS        int      `json:"phaseMs"`
}

type padCell struct {
	Label  string `json:"label"`
	Color  string `json:"color"`
	Active bool   `json:"active"`
}

type padBank struct {
	Mode   string    `json:"mode"`
	Offset int       `json:"offset"`
	Cells  []padCell `json:"cells"`
}

type deckMixerFrame struct {
	Pads    []*padBank  `json:"pads,omitempty"`
	Lights  *deckLights `json:"lights,omitempty"`
	Source  string      `json:"source"`
	AgeMS   *float64    `json:"ageMs"`
	CH1     *float64    `json:"ch1"`
	CH2     *float64    `json:"ch2"`
	Cross   *float64    `json:"crossfader"`
	Enabled *bool       `json:"crossfaderEnabled"`
}

func validMixerPosition(v *float64) bool {
	return v == nil || *v >= 0 && *v <= 1
}

func decodeDeckMixer(blob json.RawMessage) *deckMixerFrame {
	if len(blob) == 0 || len(blob) > 512 {
		return nil
	}
	d := json.NewDecoder(bytes.NewReader(blob))
	d.DisallowUnknownFields()
	var v deckMixerFrame
	if d.Decode(&v) != nil || d.Decode(new(any)) != io.EOF || v.Source != "nh10-planck" ||
		v.AgeMS == nil || math.IsNaN(*v.AgeMS) || *v.AgeMS < 0 || *v.AgeMS >= float64(mediaTTL.Milliseconds()) ||
		!validMixerPosition(v.CH1) || !validMixerPosition(v.CH2) || !validMixerPosition(v.Cross) ||
		(v.CH1 == nil && v.CH2 == nil && v.Cross == nil && v.Enabled == nil) {
		return nil
	}
	return &v
}

func agedDeckMixer(v *deckMixerFrame, elapsed time.Duration) *deckMixerFrame {
	if v == nil || v.AgeMS == nil || elapsed < 0 {
		return nil
	}
	age := *v.AgeMS + float64(elapsed.Milliseconds())
	if age >= float64(mediaTTL.Milliseconds()) {
		return nil
	}
	copy := *v
	copy.AgeMS = &age
	return &copy
}

const statusResponseLimit = 1 << 20

// The ordinary helper cannot supply deckMixer. Keep its unrelated status
// data, reserving that one field for the authenticated Deck Media companion.
func mergeDeckMixer(body []byte, mixer *deckMixerFrame) []byte {
	var root map[string]json.RawMessage
	if len(body) > statusResponseLimit || json.Unmarshal(body, &root) != nil || root == nil {
		return nil
	}
	var engine map[string]json.RawMessage
	if old := root["engine"]; len(old) != 0 && json.Unmarshal(old, &engine) != nil {
		// A non-object cannot carry the reserved property; preserve it as-is.
		return body
	}
	_, reserved := engine["deckMixer"]
	if !reserved && mixer == nil {
		return body
	}
	if engine == nil {
		engine = make(map[string]json.RawMessage)
	}
	delete(engine, "deckMixer")
	if wire, err := json.Marshal(mixer); mixer != nil && err == nil {
		engine["deckMixer"] = wire
		if valid := encodeDeckMixerStatus(root, engine); valid != nil {
			return valid
		}
		// A verified sample is optional; never return an unverified alternative
		// if inserting ours would exceed the normal /api/status response limit.
		delete(engine, "deckMixer")
	}
	if !reserved {
		return body
	}
	return encodeDeckMixerStatus(root, engine)
}

func encodeDeckMixerStatus(root, engine map[string]json.RawMessage) []byte {
	wire, err := json.Marshal(engine)
	if err != nil {
		return nil
	}
	root["engine"] = wire
	out, err := json.Marshal(root)
	if err != nil || len(out) > statusResponseLimit {
		return nil
	}
	return out
}
