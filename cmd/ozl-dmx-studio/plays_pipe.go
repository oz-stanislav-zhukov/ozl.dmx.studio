package main

import (
	"encoding/json"
	"strings"
	"time"

	"ozl.dmx.studio/internal/deckplays"
)

const playsPipePrefix = "ozl.studio.plays/v1 "

// playsPipeReply answers the desktop app's reading of the play history. Empty
// for any other line.
func playsPipeReply(line string, plays *deckplays.Recorder) string {
	payload, ok := strings.CutPrefix(line, playsPipePrefix)
	if !ok || plays == nil {
		return ""
	}
	var in struct {
		ID    int   `json:"id"`
		On    bool  `json:"on"`
		After int64 `json:"after"`
	}
	if json.Unmarshal([]byte(payload), &in) != nil || in.ID < 1 {
		return ""
	}
	rows, cursor := plays.Read(in.On, in.After, time.Now())
	body, err := json.Marshal(map[string]any{"id": in.ID, "cursor": cursor, "plays": rows})
	if err != nil {
		return ""
	}
	return playsPipePrefix + string(body) + "\n"
}
