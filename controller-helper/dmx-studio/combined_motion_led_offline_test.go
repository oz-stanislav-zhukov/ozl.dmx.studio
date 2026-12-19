package dmxstudio

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"testing"
	"time"
)

type combinedTrace struct {
	Case                                                         string
	BPM                                                          int
	Frames                                                       int
	Full, Motion, LED, Other, Defaults, RuntimeConfig, Persisted string
}

// These masks come from the two accepted product scopes. In particular panel
// drives, rotation/smoothness, strobes, lasers, effect programs, macro and reset
// bytes are deliberately not masked away. RGBW is not modified by LED punch.
func combinedMotionLane(n int) bool {
	return n == 1 || n == 2 || n == 16 || n == 17
}

func combinedLEDLane(n int) bool {
	return n == 3 || n >= 5 && n <= 12 || n == 22
}

func combinedJSONHash(t *testing.T, v map[string]any) string {
	t.Helper()
	b, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	return fmt.Sprintf("%x", sha256.Sum256(b))
}

func TestCombinedMotionLEDOfflineTrace(t *testing.T) {
	for _, scene := range []struct {
		name, style                     string
		auto, punch, moving, selectHead bool
	}{
		{"legacy", "energetic", false, true, true, false},
		{"balanced", "balanced", true, true, true, false},
		{"unarmed", "energetic", true, false, true, false},
		{"parked-armed", "energetic", true, true, false, false},
		{"moving-armed", "energetic", true, true, true, false},
		{"selected-armed", "energetic", true, true, false, true},
	} {
		for _, bpm := range []int{85, 128, 174} {
			t.Run(fmt.Sprintf("%s-%d", scene.name, bpm), func(t *testing.T) {
				f := showFeature(t)
				defaults := combinedJSONHash(t, f.Config)
				if f.Running || f.looping || len(f.Routes) != 0 ||
					f.Config["showLEDStrobe"] != false || f.Config["showLasers"] != false || f.Config["showYellowStrobe"] != false {
					t.Fatal("untouched defaults or synthetic output preconditions changed")
				}
				configureStudioAutoTest(t, f, map[string]any{
					"studioAuto": scene.auto, "showStyle": scene.style,
					"showProgram": "music", "musicMode": "hybrid", "showAccent": .8, "intensity": 255.0,
					"showLEDStrobe": scene.punch, "showLasers": false, "showYellowStrobe": false,
				})
				patch, _ := objects(f.Config["patch"])
				patch[1]["motionEnabled"] = scene.moving
				patch[1]["parkPan"], patch[1]["parkTilt"] = 133., 135.
				config := combinedJSONHash(t, f.Config)
				p := filepath.Join(f.state, "show.json")
				saved, err := os.ReadFile(p)
				if err != nil {
					t.Fatal("missing scratch-only configured snapshot", err)
				}

				// Never call Start or create a transport. Render through the ordinary
				// output path with its adapter replaced by the in-memory test sink.
				sink := &capturedOutput{}
				f.Routes = []route{{output: map[string]any{"universe": 1.0, "protocol": "ftdi"}, adapter: sink}}
				f.Running = true
				f.audio.publish(scoreSample(.44, .30, 0), time.Now(), f.audio.generation)
				first := sentPositionFrame(t, f, 0)
				if len(first) != 512 || f.looping || len(f.Routes) != 1 || f.Routes[0].adapter != sink {
					t.Fatal("fixture must stay 512-byte and capture-only")
				}
				if scene.selectHead {
					for _, key := range []manualFixture{spiderManual, headManual} {
						if _, err := f.fixtureManualAction(manualRequest(f, "auto", key, "", nil), .01); err != nil {
							t.Fatal(err)
						}
					}
				}
				full, axes, ordinary, other := sha256.New(), sha256.New(), sha256.New(), sha256.New()
				const seconds = 90
				count := seconds * int(frameRate)
				for i := 1; i <= count; i++ {
					sec := float64(i) / frameRate
					s := deviceAuditSignal(f, i, float64(bpm))
					beat := math.Mod(sec*float64(bpm)/60, 1)
					// Sustained passages, discrete accented hits, and a real
					// loss/reacquisition stretch in one sample sequence.
					s.High = .24 * (1 + .28*math.Sin(sec*.83))
					if sec >= 22 && sec < 33 && beat < .18 {
						s.Level, s.Bass, s.Mid, s.Response, s.Hit = .80, .70, .62, .77, .95
					}
					if sec >= 46 && sec < 52 {
						s = audioSnapshot{}
					}
					f.audio.publish(s, time.Now(), f.audio.generation)
					frame := sentPositionFrame(t, f, sec)
					if len(frame) != 512 || f.looping || len(f.Routes) != 1 || f.Routes[0].adapter != sink {
						t.Fatal("fixture escaped memory capture")
					}
					checkStudioChannels(t, frame, i, scene.auto && scene.style == "energetic" && scene.moving)
					full.Write(frame)
					motionPart := make([]byte, 0, 4)
					ledPart := make([]byte, 0, 10)
					otherPart := make([]byte, 0, 498)
					for j, b := range frame {
						switch {
						case combinedMotionLane(j + 1):
							motionPart = append(motionPart, b)
						case combinedLEDLane(j + 1):
							ledPart = append(ledPart, b)
						default:
							otherPart = append(otherPart, b)
						}
					}
					if len(motionPart) != 4 || len(ledPart) != 10 || len(otherPart) != 498 {
						t.Fatal("unexpected address masks")
					}
					axes.Write(motionPart)
					ordinary.Write(ledPart)
					other.Write(otherPart)
				}
				end := bytes.Clone(f.lastOutputFrames[1])
				f.Blackout() // sends only to the classified dummy capture
				if f.Running || f.looping || len(f.Routes) != 0 {
					t.Fatal("fake blackout did not close the dummy output")
				}
				if len(sink.frames) < 3 {
					t.Fatal("expected dummy blackout frames")
				}
				for _, b := range sink.frames[len(sink.frames)-3:] {
					checkStudioAutoProtected(t, b, -1)
					if !bytes.Equal(b[:2], end[:2]) || !bytes.Equal(b[15:17], end[15:17]) {
						t.Fatal("blackout created a mechanical command")
					}
				}
				got, err := os.ReadFile(p)
				if err != nil || !bytes.Equal(got, saved) {
					t.Fatal("render/takeover/blackout rewrote persisted config")
				}
				if combinedJSONHash(t, f.Config) != config {
					t.Fatal("in-memory operator settings changed during render")
				}
				report := combinedTrace{
					Case: scene.name, BPM: bpm, Frames: count,
					Full: fmt.Sprintf("%x", full.Sum(nil)), Motion: fmt.Sprintf("%x", axes.Sum(nil)),
					LED: fmt.Sprintf("%x", ordinary.Sum(nil)), Other: fmt.Sprintf("%x", other.Sum(nil)),
					Defaults: defaults, RuntimeConfig: config, Persisted: fmt.Sprintf("%x", sha256.Sum256(saved)),
				}
				j, err := json.Marshal(report)
				if err != nil {
					t.Fatal(err)
				}
				fmt.Printf("COMBINED_TRACE %s\n", j)
			})
		}
	}
}
