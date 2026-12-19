package dmxstudio

import (
	"strconv"
	"testing"
)

func rawRequest(f *Feature, key manualFixture, token string, channels map[string]any) map[string]any {
	request := manualRequest(f, "raw", key, token, nil)
	request["channels"] = channels
	return request
}

func TestRawFadersDriveEveryChannel(t *testing.T) {
	for _, key := range []manualFixture{spiderManual, headManual} {
		f := showFeature(t)
		f.frames = f.Render(0)
		caps := f.rawChannelCaps(key)
		all := map[string]any{}
		for i := range caps {
			all[strconv.Itoa(i+1)] = 250. - float64(i)
		}
		if _, err := f.Action(rawRequest(f, key, "", all)); err == nil {
			t.Fatal("raw write without Manual")
		}
		token := manualCapture(t, f, key)["leaseToken"].(string)
		f.frames = f.Render(.03)
		other := append([]byte(nil), f.frames[1]...)
		if key == headManual {
			for _, off := range bekProtected {
				if f.frames[1][bekBase+off] != 0 {
					t.Fatal("takeover alone must not light an effect", off)
				}
			}
		}
		if _, err := f.Action(rawRequest(f, key, token, all)); err != nil {
			t.Fatal(err)
		}
		f.frames = f.Render(.06)
		for i, limit := range caps {
			want := min(250-i, limit)
			if got := int(f.frames[1][key.Address-1+i]); got != want {
				t.Fatal(key.Profile, "channel", i+1, got, want)
			}
		}
		for i, v := range f.frames[1] {
			if (i < key.Address-1 || i >= key.Address-1+len(caps)) && i >= 33 && v != other[i] {
				t.Fatal("raw write left its fixture", i)
			}
		}
		for _, bad := range []map[string]any{{"0": 1.}, {"19": 1.}, {"01": 1.}, {"1": 256.}, {"1": 1.5}, {}} {
			if _, err := f.Action(rawRequest(f, key, token, bad)); err == nil {
				t.Fatal("accepted", bad)
			}
		}
		if _, err := f.Action(manualRequest(f, "release", key, token, nil)); err != nil {
			t.Fatal(err)
		}
		f.frames = f.Render(.09)
		if key == headManual {
			for _, off := range []int{12, 13, 14, 15, 16} {
				if f.frames[1][bekBase+off] != 0 {
					t.Fatal("effect stayed on after release", off)
				}
			}
		}
	}
}

func TestRawFadersEndWithTheLease(t *testing.T) {
	f := showFeature(t)
	f.frames = f.Render(0)
	token := manualCapture(t, f, headManual)["leaseToken"].(string)
	if _, err := f.Action(rawRequest(f, headManual, token, map[string]any{"13": 255., "1": 255.})); err != nil {
		t.Fatal(err)
	}
	f.frames = f.Render(.05)
	if f.frames[1][bekBase+12] != 255 || f.frames[1][bekBase] != 235 {
		t.Fatal(f.frames[1][15:33])
	}
	if _, err := f.Action(rawRequest(f, headManual, token, map[string]any{"13": nil})); err != nil {
		t.Fatal(err)
	}
	if f.frames = f.Render(.08); f.frames[1][bekBase+12] != 0 {
		t.Fatal("channel was not handed back")
	}
	if _, err := f.Action(rawRequest(f, headManual, token, map[string]any{"13": 255.})); err != nil {
		t.Fatal(err)
	}
	f.manual.leases[headManual].until = 0
	if f.frames = f.Render(.11); f.frames[1][bekBase+12] != 0 {
		t.Fatal("a lost operator left the laser on")
	}
}
