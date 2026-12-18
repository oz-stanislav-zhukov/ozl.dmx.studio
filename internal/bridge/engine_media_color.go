package bridge

import (
	"encoding/hex"
	"strings"
)

// Keep this optional field independent of the rest of the track. Invalid or
// absent input represents no color, never a persistent default or CSS string.
type deckRGB string

func (c *deckRGB) UnmarshalJSON(data []byte) error {
	*c = ""
	if len(data) != 9 || data[0] != '"' || data[1] != '#' || data[8] != '"' {
		return nil
	}
	var rgb [3]byte
	if _, err := hex.Decode(rgb[:], data[2:8]); err == nil {
		*c = deckRGB(strings.ToUpper(string(data[1:8])))
	}
	return nil
}
