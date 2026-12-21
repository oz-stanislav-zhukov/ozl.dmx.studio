//go:build js && wasm

// The console's show engine for the NY27 /stage page. Build:
// GOOS=js GOARCH=wasm go build -trimpath -ldflags="-s -w" -o stage.wasm ./cmd/stage-wasm
package main

import (
	"encoding/binary"
	"math"
	"syscall/js"

	dmxstudio "github.com/Cd1s/EngineX-OS/docs/mods/src/dmx-studio"
)

func bytesOf(v js.Value) []byte {
	if v.Type() != js.TypeObject {
		return nil
	}
	out := make([]byte, v.Get("length").Int())
	js.CopyBytesToGo(out, v)
	return out
}

func main() {
	var stage *dmxstudio.Stage
	var samples []float32
	frame := js.Global().Get("Uint8Array").New(512)
	api := map[string]any{
		// configure(json) -> error text or ""
		"configure": js.FuncOf(func(_ js.Value, a []js.Value) any {
			config := []byte(a[0].String())
			var err error
			if stage == nil {
				stage, err = dmxstudio.NewStage(config)
			} else {
				err = stage.Configure(config)
			}
			if err != nil {
				return err.Error()
			}
			return ""
		}),
		// push(bytes of a Float32Array with interleaved stereo, sampleRate)
		"push": js.FuncOf(func(_ js.Value, a []js.Value) any {
			if stage == nil {
				return nil
			}
			raw := bytesOf(a[0])
			n := len(raw) / 4
			if cap(samples) < n {
				samples = make([]float32, n)
			}
			samples = samples[:n]
			for i := range samples {
				samples[i] = math.Float32frombits(binary.LittleEndian.Uint32(raw[i*4:]))
			}
			stage.Push(samples, a[1].Int())
			return nil
		}),
		// clock(beat, bpm, positionMs, playing)
		"clock": js.FuncOf(func(_ js.Value, a []js.Value) any {
			if stage != nil {
				stage.Clock(a[0].Float(), a[1].Float(), a[2].Float(), a[3].Bool())
			}
			return nil
		}),
		// overview(Uint8Array of low/mid/high bytes, binsPerSecond)
		"overview": js.FuncOf(func(_ js.Value, a []js.Value) any {
			if stage != nil {
				stage.Overview(bytesOf(a[0]), a[1].Float())
			}
			return nil
		}),
		// frame() -> Uint8Array(512) of universe 1, reused between calls
		"frame": js.FuncOf(func(_ js.Value, _ []js.Value) any {
			if stage != nil {
				js.CopyBytesToJS(frame, stage.Frame())
			}
			return frame
		}),
		"senses": js.FuncOf(func(_ js.Value, _ []js.Value) any {
			if stage == nil {
				return ""
			}
			return stage.Senses()
		}),
		"section": js.FuncOf(func(_ js.Value, _ []js.Value) any {
			if stage == nil {
				return ""
			}
			return stage.Section()
		}),
	}
	js.Global().Set("ny27StageEngine", js.ValueOf(api))
	select {}
}
