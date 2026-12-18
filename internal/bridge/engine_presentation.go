package bridge

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"strconv"
)

func newPresentationScope() string {
	var value [16]byte
	if _, err := rand.Read(value[:]); err != nil {
		return ""
	}
	return hex.EncodeToString(value[:])
}

func presentationEpoch(scope string, at mediaLocation) string {
	if scope == "" {
		return ""
	}
	return scope + ":" + strconv.FormatUint(at.revision, 16)
}

// This second view is for Studio only. The existing deckMediaV1 remains
// clock-correlated for other consumers. The optional companion can positively
// identify a deck's current native generation when the separate clock
// briefly stalls. Never carry a generation through a failed companion read.
func mergeDeckPresentation(body []byte, scope string, at mediaLocation, tracks []mediaTrack) []byte {
	var root map[string]json.RawMessage
	if len(body) > statusResponseLimit || json.Unmarshal(body, &root) != nil || root == nil {
		return nil
	}
	const reserved = "deckPresentationV1"
	_, needStrip := root[reserved]
	delete(root, reserved)
	if epoch := presentationEpoch(scope, at); epoch != "" {
		decks := make([]mediaTrack, 0, 2)
		for _, track := range tracks {
			if track.Deck == 1 || track.Deck == 2 {
				decks = append(decks, track)
			}
		}
		wire, err := json.Marshal(struct {
			Epoch string       `json:"epoch"`
			Decks []mediaTrack `json:"decks"`
		}{epoch, decks})
		if err == nil {
			root[reserved] = wire
			if out, err := json.Marshal(root); err == nil && len(out) <= statusResponseLimit {
				return out
			}
			delete(root, reserved)
		}
	}
	if !needStrip {
		return body
	}
	out, err := json.Marshal(root)
	if err != nil || len(out) > statusResponseLimit {
		return nil
	}
	return out
}
