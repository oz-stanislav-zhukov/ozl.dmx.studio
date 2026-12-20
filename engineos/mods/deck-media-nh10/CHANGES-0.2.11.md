# Deck Media 0.2.11 (NH10)

Source = exact Deck Media 0.2.10 (rebuild with
`GOOS=linux GOARCH=arm GOARM=7 CGO_ENABLED=0 go build -trimpath -buildvcs=false -ldflags='-s -w' .`
in `companion/` reproduces the installed 0.2.10 SHA-256
665df2bfbfe2385214651df1ad0b07568971539e10963553e94abc898da4088c) plus one fix.

## Fix: saved Engine waveform on a renamed volume

Engine refers to the owner's unlabeled exFAT SD card by its own volume label
(`net://<owner>/<label>/...`, label contains a space), while Linux mounts it as
`/media/FCC3-102D`. 0.2.10 looked only for `/media/<label>` and reported
`volume_not_found_or_unsafe`, so Studio showed no waveform.

`nativewave/volume_fallback.go`: when the literal directory is missing, accept
exactly one directory under the media root that is a real current mount (same
mount proof as before) and holds both the exact relative audio file and its own
`Engine Library/Database2/m.db`. Zero or several candidates stay unavailable.
The unique Track.path row, the 250 ms duration check and inode rechecks still
apply. Nothing is guessed from names.

## Install (2026-12-19)

Only `bin/deck-media-armv7` was replaced on the console over SSH
(SHA-256 cf8fa71079fe1f80b7763be21166b284e7d3705507b0e5fa784dcb982eaa240a),
the mod restarted with its own `start.sh stop/start`. Engine, QML, mod.json on
the device were not touched (Mod Hub still lists 0.2.10). Backup of 0.2.10:
`/data/enginex/deck-media-backup-20261219-0210/`. After install both decks
report `nativeOverviewOutcome: ready` and Studio draws the overview.

Rollback: `start.sh stop`, copy the backup binary back over
`bin/deck-media-armv7`, `start.sh start`.

# Deck Media 0.2.12 (NH10)

New read-only asset `GET /engine-media/{deck}/{generation}/audio`: streams the
exact track file that the saved-overview proof matched (same path, size and
mtime; .mp3 / .wav only, at most 256 MB), only while that deck generation is
fresh and its overview is ready. Studio 0.6.30 decodes it on the PC for the
detailed scrolling wave; the console only reads the file (it is already busy
running Engine: load ~8 on 4 cores). Installed 2026-12-19 by binary swap,
SHA-256 bdcfffbee6f3e7d5d5e17501d4d28124eb2233f6596f09cc89839e6251c6480c;
backup of 0.2.11 in `/data/enginex/deck-media-backup-20261219-0211/`.

# Deck Media 0.2.16 (NH10)

- `GET /engine-media/{deck}/{generation}/detail`: the detailed three-band wave
  computed on the console with the existing low-priority decoder, now for the
  proven library file too, and only while Studio asks for it. 200 wave, 202
  `{"percent":n}`, 422 failed. About 4 s for a 4 minute mp3; the track itself
  is not downloaded.
- Covers of Apple Music tracks: Engine drops the stream row of a loaded track
  (`track_exact_row_missing`), so covers are remembered by track and by album
  while the rows are there (`nativewave/stream_covers.go`). No network request.
