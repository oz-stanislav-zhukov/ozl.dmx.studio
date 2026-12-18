# Saved Engine waveform (staged, not installed)

This reads the measured Engine tri-band **track overview**, not the high-resolution stock-screen waveform. It does not read music bytes, use a PC/Mac copy, touch QML, turn on Share Decks, or relay LAN-only EngineX endpoints.

The existing private Deck Media publisher must report the same current exact `localTrackUri` and `mediaRef` in a fresh loaded sample, with the track duration. First support is the verified Engine removable-library layout `/media/<volume>/...`. Only the unique exact, case-sensitive Engine `Track.path` on that volume is resolved to `Track.id`, and only its one `PerformanceData` row is read. Network paths, streaming references, unknown/mismatching duration, displaced or unrecognized mounts and missing analysis stay unavailable. No name search is allowed, even across two volumes. Audio inode and mount/catalog identities are rechecked; a stale or reloaded deck's result is discarded.

Device-only SQLite access is read-only, bounded and independent of the Qt/DMX thread. The worker uses Engine's existing WAL sidecars if present, does not create them, and will not recover a journal. Wave bytes are normalized only for transport; measured coverage and the original low/mid/high bin values are unchanged. The first consumer uses `kind:"native-overview"` plus `coverageMs`; its full-track view makes no claim of zoom detail or measurement beyond the saved coverage.

Relevant primary sources: [EngineX display decoder](https://github.com/Cd1s/EngineX-OS/blob/2f03c2974b0699e322ea457641e90caef504916a/pkg/enginedb/display.go), [read-only catalog lookup](https://github.com/Cd1s/EngineX-OS/blob/2f03c2974b0699e322ea457641e90caef504916a/pkg/webui/shadow_display.go), [SQLite read-only WAL](https://sqlite.org/wal.html#read_only_databases).

Current source is a preparation for a **new** Deck Media candidate. Do not run a packaging command that overwrites the recorded 0.2.1/0.2.2 archives. The user’s active device, firmware, QML files and published mod have not been changed; actual local TrackUri availability for the user's current song has not been verified here.
