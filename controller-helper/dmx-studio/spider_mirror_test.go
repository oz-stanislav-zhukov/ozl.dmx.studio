package dmxstudio

import "testing"

func TestMirrorSpiderSwapsLegsAndTurnsMotors(t *testing.T) {
	src := map[string]int{"pan": 40, "tilt": 200, "intensity": 255}
	for i, v := range []int{1, 2, 3, 4, 5, 6, 7, 8} {
		src["led"+string(rune('1'+i))] = v
	}
	plain := mirrorSpider(map[string]any{"profile": spiderShowProfile}, src)
	if plain["pan"] != 40 {
		t.Fatal("a Spider without mirror must stay as it is")
	}
	got := mirrorSpider(map[string]any{"profile": spiderShowProfile, "mirror": true}, src)
	if got["pan"] != 55 || got["tilt"] != 215 || got["intensity"] != 255 {
		t.Fatalf("motors: %v", got)
	}
	if got["led1"] != 8 || got["led4"] != 5 || got["led8"] != 1 || src["led1"] != 1 {
		t.Fatalf("leds: %v", got)
	}
	if bek := mirrorSpider(map[string]any{"profile": "BEKBOES DW-8BLL 18CH", "mirror": true}, src); bek["pan"] != 40 {
		t.Fatal("only Spiders mirror")
	}
}
