package bridge

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"time"
)

// GET /api/status/stream: the console sends its status itself over one held
// socket (helper GET /stream), and the window gets every reading at once as a
// server event. An older helper answers 404, then the window keeps polling.
const streamSilence = 5 * time.Second

func (s *statusRelay) stream(w http.ResponseWriter, r *http.Request) {
	upstream, host := s.endpoint()
	if upstream == "" {
		http.Error(w, "SSH offline; open Settings to reconnect", 503)
		return
	}
	at := s.media.location()
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	// Ends the link when the console goes quiet, which a held read cannot see.
	quiet := time.AfterFunc(streamSilence, cancel)
	defer quiet.Stop()
	req, err := http.NewRequestWithContext(ctx, "GET", upstream+"/stream", nil)
	if err != nil {
		http.Error(w, err.Error(), 500)
		return
	}
	req.Host = host
	req.Header.Set("Connection", "Upgrade")
	req.Header.Set("Upgrade", "ozl-status")
	held := *s.client
	held.Timeout = 0
	resp, err := held.Do(req)
	if err != nil {
		http.Error(w, "SSH tunnel / DMX helper unavailable: "+err.Error(), 502)
		return
	}
	defer resp.Body.Close()
	link, ok := resp.Body.(io.ReadWriteCloser)
	if resp.StatusCode != http.StatusSwitchingProtocols || !ok {
		http.Error(w, "this helper has no status socket", http.StatusNotImplemented)
		return
	}
	defer context.AfterFunc(ctx, func() { link.Close() })()
	out := http.NewResponseController(w)
	_ = out.SetReadDeadline(time.Time{})
	w.Header().Set("Content-Type", "text/event-stream")
	lines := bufio.NewScanner(link)
	lines.Buffer(make([]byte, 64<<10), statusResponseLimit)
	root := map[string]json.RawMessage{}
	for lines.Scan() {
		quiet.Reset(streamSilence)
		if _, err := link.Write([]byte{'.'}); err != nil {
			return
		}
		if s.media.location() != at || json.Unmarshal(lines.Bytes(), &root) != nil || root == nil {
			return // the window reconnects and starts from a complete reading
		}
		body, err := json.Marshal(root)
		if err != nil {
			return
		}
		data := s.complete(body, at)
		if data == nil {
			return
		}
		_ = out.SetWriteDeadline(time.Now().Add(streamSilence))
		var event bytes.Buffer
		event.WriteString("data: ")
		if json.Compact(&event, data) != nil {
			return
		}
		event.WriteString("\n\n")
		if _, err := w.Write(event.Bytes()); err != nil || out.Flush() != nil {
			return
		}
	}
}

// statusRelay adds what this PC knows about the decks to a helper reading.
type statusRelay struct {
	client   *http.Client
	endpoint func() (string, string)
	media    *mediaRelay
	scope    string
	recent   *recentStatus
}

func (s *statusRelay) complete(data []byte, asked mediaLocation) []byte {
	at, tracks, mixer := s.media.currentStatus()
	if asked != at {
		// A reconnect overlapped this read. Do not attribute either
		// optional observation to the previous helper response.
		tracks, mixer = nil, nil
	}
	data = mergeDeckPresentation(mergeDeckMixer(mergeEngineMedia(data, tracks), mixer), s.scope, at, tracks)
	if data != nil {
		s.recent.keep(data, at)
	}
	return data
}
