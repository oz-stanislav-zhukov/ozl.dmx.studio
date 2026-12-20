package nativewave

import "testing"

func TestStreamCoverOfADroppedRow(t *testing.T) {
	c := coverIndex{keys: map[string][]byte{}}
	const album = "streaming://AppleMusic/Track/11%3A%3AC%3Aal%3A77"
	c.add(album, []byte("a"))
	c.add("streaming://AppleMusic/Track/12%3A%3AC%3Apl%3A88", []byte("p"))
	for ref, want := range map[string]string{
		album: "a", "streaming://AppleMusic/Track/19%3A%3AC%3Aal%3A77": "a", "streaming://AppleMusic/Track/12%3A%3AC%3Apl%3A88": "p",
		"streaming://AppleMusic/Track/13%3A%3AC%3Apl%3A88": "", "streaming://AppleMusic/Track/11%3A%3AC%3Aal%3A78": "", "net://x/77": "",
	} {
		if got := string(c.find(ref)); got != want {
			t.Fatal(ref, got)
		}
	}
}
