package main

import (
	"bytes"
	"ozl.dmx.studio/internal/ny27nowplaying"
	"strings"
	"testing"
)

func TestHistoryLifecyclePipeSeparateAndNotHTTP(t *testing.T) {
	dir := t.TempDir()
	h := ny27nowplaying.NewHistoryController(dir, nil, nil)
	np := ny27nowplaying.NewController(dir, nil, nil)
	in := historyPipePrefix + `{"id":1,"op":"get"}` + "\n" + historyPipePrefix + `{"id":2,"op":"set","enabled":true}` + "\n" + nowPlayingPipePrefix + `{"id":3,"op":"get"}` + "\n" + historyPipePrefix + `{"id":4,"op":"set","token":"foreign","enabled":true}` + "\n"
	out := new(bytes.Buffer)
	serveNY27DesktopPipe(strings.NewReader(in), out, np, h)
	lines := strings.Split(strings.TrimSpace(out.String()), "\n")
	if len(lines) != 3 || !strings.HasPrefix(lines[0], historyPipePrefix) || !strings.HasPrefix(lines[1], historyPipePrefix) || !strings.HasPrefix(lines[2], nowPlayingPipePrefix) || !strings.Contains(lines[1], `"accepted":false`) || strings.Contains(out.String(), "foreign") {
		t.Fatal("private IPC crossed features or disclosed secrets")
	}
}
