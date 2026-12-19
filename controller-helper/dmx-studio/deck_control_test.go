package dmxstudio

import (
	"encoding/json"
	"testing"
)

type fakePanel struct{ sent [][4]int }

func (p *fakePanel) Note(ch, note, v int) error {
	p.sent = append(p.sent, [4]int{0, ch, note, v})
	return nil
}
func (p *fakePanel) CC(ch, cc, v int) error {
	p.sent = append(p.sent, [4]int{1, ch, cc, v})
	return nil
}
func (p *fakePanel) Listen(<-chan struct{}, func(int, int, int)) {}
func (p *fakePanel) Close() error                                { return nil }

// Messages measured from the console panel on 2026-12-19 (7-bit CC 14 on
// channel 15 / 0 / 1) and Play from its assignment file (note 10, ch 2/3).
func TestDeckControlSendsPanelMessages(t *testing.T) {
	f := &Feature{}
	p := &fakePanel{}
	f.deckCtl.midi = p
	act := func(m map[string]any) error { _, err := f.deckControlAction(m); return err }
	n := func(s string) json.Number { return json.Number(s) }
	for _, m := range []map[string]any{
		{"op": "play", "deck": n("1")},
		{"op": "play", "deck": n("2")},
		{"op": "crossfader", "value": n("0.5")},
		{"op": "volume", "deck": n("2"), "value": n("1")},
	} {
		if err := act(m); err != nil {
			t.Fatal(m, err)
		}
	}
	want := [][4]int{{0, 2, 10, 127}, {0, 2, 10, 0}, {0, 3, 10, 127}, {0, 3, 10, 0}, {1, 15, 14, 64}, {1, 1, 14, 127}}
	if len(p.sent) != len(want) {
		t.Fatalf("sent %v", p.sent)
	}
	for i := range want {
		if p.sent[i] != want[i] {
			t.Fatalf("message %d: %v want %v", i, p.sent[i], want[i])
		}
	}
	for _, bad := range []map[string]any{
		{"op": "play", "deck": n("3")},
		{"op": "volume", "deck": n("1"), "value": n("1.2")},
		{"op": "crossfader"},
		{"op": "eject", "deck": n("1"), "value": n("0")},
	} {
		if act(bad) == nil {
			t.Fatalf("accepted %v", bad)
		}
	}
	if len(p.sent) != len(want) {
		t.Fatal("rejected request still sent MIDI")
	}
	if panelSlot(15, 14) != 0 || panelSlot(1, 14) != 2 || panelSlot(2, 14) != -1 || panelSlot(0, 3) != -1 {
		t.Fatal("panel slots")
	}
}
