package midimapper

import (
	"encoding/json"
	"testing"
)

// Studio seek: one pending seek per deck (newest wins), delivered to that
// deck through the bridge as Track/SetSongPosition, then the bridge goes
// back to the controller deck without taking the seeked deck's state.
func TestRemoteSeekRoutesNewestPerDeck(t *testing.T) {
	f := testMapper(t)
	for _, pos := range []float64{.2, .7} {
		if _, err := f.Action(map[string]any{"action": "remote-seek", "deck": json.Number("1"), "pos": pos}); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := f.Action(map[string]any{"action": "remote-seek", "deck": json.Number("5"), "pos": .5}); err == nil {
		t.Fatal("deck 5 accepted")
	}
	if _, err := f.Action(map[string]any{"action": "remote-seek", "deck": json.Number("2"), "pos": 1.5}); err == nil {
		t.Fatal("pos 1.5 accepted")
	}
	r, err := f.Action(map[string]any{"action": "poll"})
	if err != nil {
		t.Fatal(err)
	}
	o := r.(object)
	v := o["values"].(object)
	if o["targetDeck"] != 1 || v["setPosNorm"] != .7 || o["seq"].(int64) == 0 {
		t.Fatalf("seek batch: %+v", o)
	}
	r, _ = f.Action(map[string]any{"action": "poll"})
	if o := r.(object); len(o["values"].(object)) != 0 {
		t.Fatalf("seek delivered twice: %+v", o)
	}
}
