# MIDI Mapper 1.2.0 + ozl remote-seek

Source copied from the mapper installed on the owner's console
(`/data/enginex/mods/midi-controller-mapper`, 1.2.0), with one addition for
ozl.dmx.studio deck control (2026-12-19):

- `POST /action {"action":"remote-seek","deck":1..4,"pos":0..1}` (loopback
  helper contract). Queues one seek per deck (newest wins); the existing
  EmbeddedMain bridge applies it as `/Engine/DeckN/Track/SetSongPosition`.
  Afterwards the bridge waits for the controller deck's own state again, so
  tempo soft takeover never reads the seeked deck.
- `src/helper/features.go` registers only the mapper (this binary is
  installed only in the mapper's mod directory).

Build: from `src/`,
`GOOS=linux GOARCH=arm GOARM=7 CGO_ENABLED=0 go build -trimpath -buildvcs=false -ldflags='-s -w' -o enginex-mod-helper-armv7 ./helper`.
Tests run from this folder (presets are read from the working directory).

Installed 2026-12-19, SHA a1f21dc02297192a10b843b12c13a9778198d716583a2b1f1e2a891d1b3954c3;
backup `/data/enginex/midi-mapper-backup-20261219-ozl-seek`.
