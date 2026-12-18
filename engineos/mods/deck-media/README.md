# Deck Media 0.2.2, NH10 deck-color candidate

This package is for Mixstream Pro Go (NH10), Engine 5.4.0 / EngineX 5.4.0.3, with the exact pinned stock ArtistSong leaf. This candidate is **offline only**, not installed or verified on Numark. The known-good 0.2.1 metadata package is preserved unchanged. A prior 0.1.3 overlay produced a UI readiness timeout; the cause has not been proved. Do not reinstall 0.1.3 for comparison.

- The original artist/title UI is byte-for-byte unchanged except for one appended passive QtObject in its existing leaf. The observer runs only while the native ArtistSong component is visible and reads the real deck properties, like the previously confirmed 0.1.1 metadata path. It adds no window, item, drawing, layout, capture, background deck traversal, playback action or DMX hook.
- It sends async, device-only metadata to a fixed loopback receiver. Track title, artist and key come from Engine. Unknown or stale fields are omitted. Native Hide Title/Artist is honored, including artwork.
- For the loaded visible deck only, the existing 850 ms heartbeat reads the effective Planck `/Engine/Deck{deck}/Color`. For a blank value it can read `/Client/Preferences/Profile/Application/PlayerColor{deck}` on that same deck, as in the NH10 two-deck path of [EngineX r4's color handling](https://github.com/Cd1s/EngineX-OS/blob/2f03c2974b0699e322ea457641e90caef504916a/tools/ui-mod/build_packs.py). Nothing writes either property. Opaque Qt RGB or an exact six-digit hex becomes `deckMediaV1.decks[].deckColor`; color is absent for an unsupported source. A new heartbeat without color clears it. Color never selects a deck, changes a track generation, or comes from Camelot or the desktop theme.
- The Go worker may read a front-cover APIC from **the same current track's exact `TrackUri`**, only for a regular local MP3 under `/media` or `/mnt`. It resolves and verifies containment before opening, does not search folders or match by title, and reads only a bounded ID3v2.3/v2.4 tag. It rejects streaming/linked, malformed, ambiguous, oversized, unsupported and non-front-art files. The result is resized/re-encoded from the real JPEG/PNG, stripping attached metadata. Before publication it rechecks deck, generation and freshness. Nothing is rendered or saved on the Engine UI thread. No source URI or raw audio is published.
- No gradient, generated cover or waveform is synthesized by the mod. The desktop UI may show its separate Camelot fallback. A source without an exact supported front cover returns no image. Leave the unsupported image absent; do not reuse a previous one.

Device listener `127.0.0.1:17846` serves GET `/status` and generation-specific `/engine-media/{deck}/{generation}/artwork`. The desktop forward remains `27846 -> 17846`. The publisher listener `127.0.0.1:17847` is device-only. Do not forward it or make it public. The helper neither stops nor restarts Engine or DMX.

## Build and packaging

From this module, use local PowerShell with Go 1.26 and Node 24. `build.ps1` runs the offline tests, cross-builds a static little-endian Linux ARMv7 helper, verifies the exact 9379-byte stock leaf SHA256 and the NH10-only manifest, and writes the installable `dist/deck-media-0.2.2.tar.gz` plus the delivery ZIP. The installed leaf source is private and the composer must refuse a different one. Do not use another model or release's archive. The delivery ZIP wraps the tar archive, instructions, and digest; Mod Hub takes the inner tar archive, not the ZIP.

### Mod Hub r4 validation

The 0.2.0 archive was rejected at upload. The r4 bracket scanner read the end of the JavaScript URI regex as a line comment and lost the closing parenthesis. In 0.2.1 ordinary string-prefix checks preserve the same route to local media. The stock leaf, background worker and hardware activation steps are otherwise unchanged.

On Linux/WSL with Go 1.26, run `sh verify-modhub-r4.sh /path/to/EngineX-OS` against a local Git clone with tag `v5.4.0.3-r4`. The runner pins commit `2f03c2974b0699e322ea457641e90caef504916a` and runs the unmodified `pkg/mods.InstallArchive` against the actual rejected 0.2.0 and accepted 0.2.1 tarballs, then upgrades a disabled 0.2.1 to this 0.2.2 archive, checks that direct downgrade is rejected, removes only the disabled candidate via r4, and restores the original 0.2.1 archive while disabled. The local NH10 fixture starts with 0.1.3 disabled and quarantine on. This does not run Engine, activate a mod, or connect to the device.

Use [VERIFY-AND-ROLLBACK.md](VERIFY-AND-ROLLBACK.md) before considering a single separately authorized activation. No device write, reload, or installation was part of this build.

References: [EngineX Mod Hub format](https://github.com/Cd1s/EngineX-OS/blob/v5.4.0.3-r4/docs/mods/src/helper-template/README.md), [ID3v2.3 APIC](https://id3.org/id3v2.3.0), [ID3v2.4 frames](https://id3.org/id3v2.4.0-frames), [ID3v2.4 structure](https://id3.org/id3v2.4.0-structure).
