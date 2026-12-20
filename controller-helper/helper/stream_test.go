package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"net"
	"strings"
	"sync"
	"testing"
	"time"
)

type fakeFeature struct{ n int }

func (f *fakeFeature) Status() (any, error) {
	f.n++
	return map[string]any{"running": false, "n": f.n, "config": map[string]any{"a": 1}}, nil
}
func (f *fakeFeature) Action(map[string]any) (any, error) { return map[string]any{"ok": true}, nil }
func (f *fakeFeature) Close()                             {}

func TestStreamSendsChangesAndWaitsForAnswers(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	port := ln.Addr().(*net.TCPAddr).Port
	h := handler{port: port, feature: &fakeFeature{}, mu: new(sync.Mutex)}
	go func() {
		for {
			c, err := ln.Accept()
			if err != nil {
				return
			}
			h.handle(c)
		}
	}()
	conn, err := net.Dial("tcp", ln.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	fmt.Fprintf(conn, "GET /stream HTTP/1.1\r\nHost: 127.0.0.1:%d\r\nConnection: Upgrade\r\nUpgrade: ozl-status\r\n\r\n", port)
	r := bufio.NewReader(conn)
	for line := ""; line != "\r\n"; {
		if line, err = r.ReadString('\n'); err != nil {
			t.Fatal(err)
		}
		if strings.HasPrefix(line, "HTTP/") && !strings.Contains(line, " 101 ") {
			t.Fatal(line)
		}
	}
	read := func() map[string]json.RawMessage {
		_ = conn.SetReadDeadline(time.Now().Add(time.Second))
		line, err := r.ReadBytes('\n')
		if err != nil {
			return nil
		}
		var v map[string]json.RawMessage
		if json.Unmarshal(line, &v) != nil {
			t.Fatal(string(line))
		}
		return v
	}
	if first := read(); first["config"] == nil || first["running"] == nil {
		t.Fatal("first line is not complete", first)
	}
	if next := read(); next["config"] != nil || next["n"] == nil {
		t.Fatal("only changes expected", next)
	}
	// An ordinary request still works while the socket is held.
	if !probe(port) {
		t.Fatal("status blocked by the stream")
	}
	read()
	read()
	if read() != nil {
		t.Fatal("sent ahead of the answers")
	}
	_, _ = conn.Write([]byte("...."))
	if read() == nil {
		t.Fatal("did not go on after the answers")
	}
}
