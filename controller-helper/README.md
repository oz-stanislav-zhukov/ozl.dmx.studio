# Scoped DMX Studio helper extension

Source copied via read-only SSH from the installed DMX Studio 1.2.0 on 2026-12-17. Original license is in LICENSE (GPL-3.0-or-later). Original source and binary are preserved in ../QA/v0.3.1/.

Local modifications dated 2026-12-17:

- Added dmx-studio/profiles.go: validation and summary of JSON custom profiles.
- Extended dmx-studio/feature.go: custom patch widths, rendering, saved configuration, status capability and stopped-output guard for changing profile maps.
- helper/features.go dispatches only DMX Studio. This binary belongs ONLY in the DMX Studio mod directory; other installed mods retain their own unmodified helper binaries. Existing HTTP helper main.go, clock, transport, MIDI, QML and Engine processes retain their implementations.

Build from this directory in PowerShell:

```powershell
$env:GOOS='linux'
$env:GOARCH='arm'
$env:GOARM='7'
$env:CGO_ENABLED='0'
go build -trimpath -ldflags='-s -w' -o ../dmx-helper-custom-profiles-armv7 ./helper
go vet ./dmx-studio ./helper
go test -c -o ../QA/dmx-profiles-armv7.test ./dmx-studio
```

Run the test binary on Linux ARMv7 with working directory helper-src/dmx-studio and profiles/mini-spider-15ch.json two directories above it. Tests construct offline Feature instances, use temporary show.json files and compute frames; they do not open serial/USB adapters or start output loops.

Installed backup: `/data/enginex/mods-state/dmx-studio/backups/custom-profiles-20261217-v032`. The original binary, show.json, feature.go and dispatch source are preserved there. Installation record is ../QA/install-custom-profiles.sh. Do not rerun that one-time installer against a changed or already updated helper.


Audio extension v0.4.0 (2026-12-17): dmx-studio/audio.go adds RMS/band/onset analysis and off/beat/audio/hybrid modes. audiotap/tap_linux.go derives from the pinned v5.4.0.3-r4 reader, with exclusive ownership. No Engine/audio-driver changes. All new tests and real source evidence are in ../QA/VALIDATION-v0.4.0.md. Current backup: /data/enginex/mods-state/dmx-studio/backups/audio-reactive-20261217-v040. Build current helper with -o ../dmx-helper-audio-armv7. Do not reuse this helper for other mods.
