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
