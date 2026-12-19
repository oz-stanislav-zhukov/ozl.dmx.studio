package main

import (
	"bufio"
	"encoding/json"
	"io"
	"log"
	"os"
	"runtime"
	"strings"

	"ozl.dmx.studio/internal/deckplays"
	"ozl.dmx.studio/internal/ny27nowplaying"
)

const nowPlayingPipePrefix = "ozl.ny27.now-playing/v1 "
const historyPipePrefix = "ozl.ny27.history/v1 "

// Consume the credential before creating the device bridge or spawning SSH.
// Provisioning a key does not opt in; only the local persisted switch does.
func takeNY27NowPlaying() *ny27nowplaying.Publisher {
	token := os.Getenv(ny27nowplaying.TokenEnv)
	_ = os.Unsetenv(ny27nowplaying.EnabledEnv) // discard the old dev-only flag
	_ = os.Unsetenv(ny27nowplaying.TokenEnv)
	if runtime.GOOS != "windows" || token == "" {
		return nil
	}
	publisher, err := ny27nowplaying.New(token)
	if err != nil {
		log.Print("NY27 Now Playing not configured: the dedicated publisher token is invalid")
		return nil
	}
	return publisher
}

type nowPlayingControlRequest struct {
	ID      int    `json:"id"`
	Op      string `json:"op"`
	Enabled *bool  `json:"enabled,omitempty"`
}

type nowPlayingControlReply struct {
	ID       int                   `json:"id"`
	Accepted bool                  `json:"accepted"`
	Report   ny27nowplaying.Report `json:"report"`
}

// This is the already-private parent/child lifecycle pipe, not an HTTP route.
// Ignore malformed or oversized records; they neither write a setting nor
// interfere with DMX. Closing the pipe still shuts down the local bridge.
func serveNY27DesktopPipe(r io.Reader, w io.Writer, controller *ny27nowplaying.Controller, history ...*ny27nowplaying.HistoryController) {
	serveDesktopPipe(r, w, nil, controller, history...)
}

func serveDesktopPipe(r io.Reader, w io.Writer, plays *deckplays.Recorder, controller *ny27nowplaying.Controller, history ...*ny27nowplaying.HistoryController) {
	buf := bufio.NewReaderSize(r, 512)
	oversized := false
	for {
		line, err := buf.ReadSlice('\n')
		if err == bufio.ErrBufferFull {
			oversized = true
			continue
		}
		if err != nil {
			return
		}
		if oversized {
			oversized = false
			continue
		}
		if reply := playsPipeReply(string(line), plays); reply != "" {
			if _, err = io.WriteString(w, reply); err != nil {
				return
			}
			continue
		}
		prefix := nowPlayingPipePrefix
		var selected interface {
			Report() ny27nowplaying.Report
			SetEnabled(bool) (ny27nowplaying.Report, bool)
		}
		if strings.HasPrefix(string(line), historyPipePrefix) {
			prefix = historyPipePrefix
			if len(history) == 1 && history[0] != nil {
				selected = history[0]
			}
		} else if controller != nil {
			selected = controller
		}
		payload, ok := strings.CutPrefix(string(line), prefix)
		if !ok || selected == nil {
			continue
		}
		var in nowPlayingControlRequest
		parser := json.NewDecoder(strings.NewReader(payload))
		parser.DisallowUnknownFields()
		if parser.Decode(&in) != nil || parser.Decode(new(json.RawMessage)) != io.EOF || in.ID < 1 || in.ID > 2147483647 {
			continue
		}
		out := nowPlayingControlReply{ID: in.ID, Accepted: true}
		switch {
		case in.Op == "get" && in.Enabled == nil:
			out.Report = selected.Report()
		case in.Op == "set" && in.Enabled != nil:
			out.Report, out.Accepted = selected.SetEnabled(*in.Enabled)
		default:
			continue
		}
		body, err := json.Marshal(out)
		if err != nil {
			continue
		}
		if _, err = io.WriteString(w, prefix+string(body)+"\n"); err != nil {
			return
		}
	}
}
