package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"io"
	"net"
	"strconv"
	"sync"
	"sync/atomic"
	"time"
)

// A held socket for Studio: after "101 Switching Protocols" the helper itself
// sends the status, one JSON object per line. The first line is complete, the
// next ones hold only the top-level keys that changed. The reader answers every
// line with one byte. Read only: nothing sent here can act on the show.
const (
	streamProtocol = "ozl-status"
	streamEvery    = 100 * time.Millisecond
	streamAhead    = 4 // unanswered lines; a slow link gets fewer and fresh ones
	streamSilence  = 5 * time.Second
	maxStreams     = 4
)

var streams atomic.Int32

func (h handler) statusParts() (map[string]json.RawMessage, error) {
	// Encoded under the request lock: an action may change the same maps.
	h.mu.Lock()
	defer h.mu.Unlock()
	v, err := h.feature.Status()
	if err != nil {
		return nil, err
	}
	fields, ok := v.(map[string]any)
	if !ok {
		return nil, io.ErrUnexpectedEOF
	}
	parts := make(map[string]json.RawMessage, len(fields)+1)
	for k, field := range fields {
		if parts[k], err = json.Marshal(field); err != nil {
			return nil, err
		}
	}
	return parts, nil
}

func (h handler) stream(conn net.Conn, r *bufio.Reader) {
	defer conn.Close()
	if streams.Add(1) > maxStreams {
		streams.Add(-1)
		reply(conn, 503, map[string]string{"error": "too many status streams"})
		return
	}
	defer streams.Add(-1)
	_ = conn.SetDeadline(time.Now().Add(streamSilence))
	if _, err := io.WriteString(conn, "HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: "+streamProtocol+"\r\n\r\n"); err != nil {
		return
	}
	var mu sync.Mutex
	var sent []time.Time
	rtt := -1
	answered, gone := make(chan struct{}, 1), make(chan struct{})
	go func() {
		defer close(gone)
		for {
			_ = conn.SetReadDeadline(time.Now().Add(streamSilence))
			if _, err := r.ReadByte(); err != nil {
				return
			}
			mu.Lock()
			if len(sent) > 0 {
				rtt = int(time.Since(sent[0]).Milliseconds())
				sent = sent[1:]
			}
			mu.Unlock()
			select {
			case answered <- struct{}{}:
			default:
			}
		}
	}()
	tick := time.NewTicker(streamEvery)
	defer tick.Stop()
	last := map[string]json.RawMessage{}
	for {
		mu.Lock()
		waiting, trip := len(sent), rtt
		mu.Unlock()
		if waiting >= streamAhead {
			select {
			case <-answered:
				continue
			case <-gone:
				return
			}
		}
		parts, err := h.statusParts()
		if err != nil {
			return
		}
		if trip >= 0 {
			parts["streamRttMs"] = json.RawMessage(strconv.Itoa(trip))
		}
		changed := map[string]json.RawMessage{}
		for k, v := range parts {
			if !bytes.Equal(last[k], v) {
				changed[k] = v
			}
		}
		last = parts
		line, err := json.Marshal(changed)
		if err != nil {
			return
		}
		mu.Lock()
		sent = append(sent, time.Now())
		mu.Unlock()
		_ = conn.SetWriteDeadline(time.Now().Add(streamSilence))
		if _, err := conn.Write(append(line, '\n')); err != nil {
			return
		}
		select {
		case <-tick.C:
		case <-gone:
			return
		}
	}
}
