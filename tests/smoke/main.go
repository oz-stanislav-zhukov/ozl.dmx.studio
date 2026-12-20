// Isolated browser QA server. This program never starts SSH or opens DMX/audio.
package main

import (
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"net/http/httptest"
	"os"
	"ozl.dmx.studio/internal/bridge"
	"sync"
	"time"
)

func main() {
	var profile map[string]any
	data, err := os.ReadFile("profiles/mini-spider-15ch.json")
	if err != nil {
		panic(err)
	}
	if err = json.Unmarshal(data, &profile); err != nil {
		panic(err)
	}
	config := map[string]any{"outputs": []any{map[string]any{"protocol": "ftdi", "universe": 1, "device": "/dev/ttyUSB0"}}, "patch": []any{map[string]any{"profile": "LED Mini Spider 15CH", "universe": 1, "address": 1, "x": .5, "y": .5}}, "customProfiles": map[string]any{"LED Mini Spider 15CH": profile}, "effect": "Circle", "bpm": 128, "speed": 4, "phraseBeats": 0, "followDeck": true, "midiClock": false, "intensity": 40, "red": 255, "green": 255, "blue": 255, "pan": 32768, "tilt": 32768, "width": 16000, "height": 16000, "smokeLevel": 0, "smokeInterval": 30, "smokeDuration": 2, "smokeArmed": false, "musicMode": "hybrid", "audioGain": 2, "audioGateDB": -60, "audioSensitivity": 1, "futureField": "preserve"}
	var mu sync.Mutex
	running, online := false, true
	actions := []map[string]any{}
	began := time.Now()
	snapshot := func() map[string]any {
		frames := make([]int, 512)
		frames[0] = 128
		frames[1] = 128
		frames[2] = 40
		return map[string]any{"running": running, "config": config, "profiles": map[string]any{"LED Mini Spider 15CH": []string{"pan", "tilt", "intensity", "zero", "constant", "constant", "constant", "constant", "constant", "constant", "constant", "constant", "zero", "zero", "zero"}, "LED Par": []string{"dimmer", "red", "green", "blue"}, "Smoke": []string{"smoke"}}, "capabilities": map[string]int{"customProfiles": 1, "audioReactive": 1}, "frames": map[string]any{"1": frames}, "clock": map[string]any{"source": "deck", "sourceOrigin": "QA mock, no hardware", "deck": 1, "playing": true, "bpm": 128, "beat": math.Mod(time.Since(began).Seconds()*128/60, 4)}, "audio": map[string]any{"enabled": true, "available": true, "state": "listening", "source": "QA synthetic source", "sampleRate": 44100, "level": .6, "bass": .5, "mid": .4, "high": .2, "hit": .5, "dbFS": -30, "ageMs": 0}, "error": ""}
	}
	helper := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		if !online {
			w.WriteHeader(503)
			json.NewEncoder(w).Encode(map[string]string{"error": "QA mock offline"})
			return
		}
		if r.Method == "POST" {
			var action map[string]any
			if json.NewDecoder(r.Body).Decode(&action) != nil {
				http.Error(w, "invalid JSON", 400)
				return
			}
			actions = append(actions, action)
			switch action["action"] {
			case "configure":
				config = action["config"].(map[string]any)
			case "start":
				running = true
			case "stop":
				running = false
				config["smokeArmed"] = false
			}
		}
		json.NewEncoder(w).Encode(snapshot())
	}))
	defer helper.Close()
	h := bridge.New(bridge.Config{Client: helper.Client(), Upstream: helper.URL, Authority: "127.0.0.1:17838", Version: "0.5.0-QA", SSHHost: "QA mock, NO HARDWARE", TunnelPort: "none", Assets: http.FileServer(http.Dir("web/dist"))})
	server := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Host != "127.0.0.1:17838" {
			http.Error(w, "local QA only", 403)
			return
		}
		if r.URL.Path == "/qa/log" {
			mu.Lock()
			defer mu.Unlock()
			w.Header().Set("Content-Type", "application/json")
			json.NewEncoder(w).Encode(actions)
			return
		}
		if r.URL.Path == "/qa/online" && r.Method == "POST" {
			var body struct {
				Online bool `json:"online"`
			}
			if json.NewDecoder(r.Body).Decode(&body) != nil {
				http.Error(w, "bad QA control", 400)
				return
			}
			mu.Lock()
			online = body.Online
			mu.Unlock()
			return
		}
		h.ServeHTTP(w, r)
	})
	fmt.Println("Isolated QA UI at http://127.0.0.1:17838 (NO SSH, NO DMX)")
	panic(http.ListenAndServe("127.0.0.1:17838", server))
}
