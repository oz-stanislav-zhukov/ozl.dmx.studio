# Deck Media 0.2.2: offline acceptance

Scope: NH10, Engine 5.4.0 / EngineX r4. No SSH, device access, device package installation, activation, UI reload, or DMX output during these checks. The actual RGB selected on a physical NH10 is not verified.

| Deliverable in `dist/` | SHA-256 |
| --- | --- |
| `deck-media-0.2.2.tar.gz` (2,963,146 bytes) | `bd47e1fa1c47261cd120dd84f8eb01812e10ba9ffa74ce1afc570c27dee5c286` |
| `deck-media-0.2.2-NH10-candidate.zip` | `4577f05dbf674fd2027f8b5a317d50ca1012952cdbd80c7ecf09fbfb1bce59a5` |
| Preserved `deck-media-0.2.1.tar.gz` | `a1ede07f35b78dc91d1c92eb42209bae999797d194aa4a7b00b16de8f3cb92f8` |
| Preserved `deck-media-0.2.1-NH10-candidate.zip` | `7e4f5d5e2eb12930ed920f5a51b700a37fdc84a286baf9794f9cb065da2a4ddd` |

- `node qml_cover.test.mjs` exercised the same visible ArtistSong publisher: two independent path-specific effective colors, same-deck preference fallback, opaque Qt channels, missing/invalid values and a throwing property. No new timer, scene traversal, native property write or extra request. Privacy/loading/hidden cases do not read a color.
- `go test ./... -count=1` in this module passed, including optional field validation, the actual snapshot/status handlers, identity change, unload and expiry. Changing A's color keeps the generation and does not change B.
- `go test ./internal/bridge -count=1` and `node --test tests/engine-media.test.mjs` at project root passed. The ordinary Windows `GET /api/status` handled two local test decks, A-only color change, unrelated source, stale/incomplete clock, wrong-type color, and a new generation with no color. B remained current. The desktop media freshness limit is 1,500 ms.
- `build.ps1` built static little-endian Linux ARMv7 and recovered the exact baseline QML after reversing its one insertion. Archive inventory is still the same five files. The ZIP contains this exact installable TAR, matching checksum, and current rollback instructions.
- `verify-modhub-r4.sh build/modhub-r4` used upstream r4 commit `2f03c2974b0699e322ea457641e90caef504916a`, offline, in a disposable fixture. It reproduced rejection of 0.2.0, accepted 0.2.1 and then 0.2.2 disabled without applying any overlay, refused direct downgrade, then accepted the original 0.2.1 after uninstalling only the disabled candidate. Quarantine remained intact.

For the physical check and scoped recovery path, use [VERIFY-AND-ROLLBACK.md](VERIFY-AND-ROLLBACK.md). Do not infer hardware acceptance from the fixture.
