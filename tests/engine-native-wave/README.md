# Independent EngineX r4 waveform QA

This QA is source-only and offline. No test opens an audio file or a real Engine library, uses SSH, imports a device mod, or sends a playback/DMX command. Fixture bands are analysis bytes, not generated music or a fallback used by Studio.

## Source evidence

- [EngineX r4 decoder](https://github.com/Cd1s/EngineX-OS/blob/2f03c2974b0699e322ea457641e90caef504916a/pkg/enginedb/display.go#L31-L104): the saved overview is qCompress data with ordered low/mid/high analysis triplets and a final sentinel that is not a sample. Bin timing comes from the actual sample rate and samples per bin.
- [EngineX r4 Shadow Display](https://github.com/Cd1s/EngineX-OS/blob/2f03c2974b0699e322ea457641e90caef504916a/pkg/webui/shadow_display.go#L1144-L1285): it can use read-only saved performance analysis from the matched track row. Its public display selection is for composed shadow/peer or Line In lanes, not a documented guarantee for the unit's own two local decks. Persisted native overview and detailed tiles are different.
- A role, equal title/artist, visible deck label, or File/Share Decks capability is not proof of a current local track match. An exact device-side track identity and fresh current deck/generation are required both before and after obtaining the analysis. If unavailable or ambiguous, report it as unavailable. Do not request raw audio, enumerate a browser's library, or substitute local PCM.
- The separate Mac operator gateway is not part of a frozen Studio release. Its updated source independently validates and renders the native overview over authenticated, private TLS fixtures. See [Mac operator gateway](../../operator-web/README.md). A Mac browser on the user’s actual tailnet was not used.

## Run

In the project root:

~~~powershell
go test ./tests/engine-native-wave ./internal/bridge
node --test tests/engine-native-wave-contract.test.mjs
node tests/engine-native-wave-ui-smoke.mjs <isolated-production-dist>
~~~

The Go fixture uses the actual Studio bridge with synthetic loopback Engine clock and companion endpoints. The browser fixture uses hidden Edge and only the supplied renderer, localhost GETs for status/profiles/static assets and exact waveform routes. Neither needs credentials or an audio file. It exercises independently colored A/B lanes, near-start and actual track end, delayed replies on a same-title track change, bad MIME, stale state, and a 375px viewport. The model tests also sample at exactly zero, the quarters, the last measured bin, and beyond the track.

To gate the new r4 contract (after both producers and consumers are implemented):

~~~powershell
$env:OZL_ENFORCE_NATIVE_R4='1'
go test ./tests/engine-native-wave -count=1
node --test tests/engine-native-wave-contract.test.mjs
node tests/engine-native-wave-ui-smoke.mjs <isolated-production-dist>
Remove-Item Env:OZL_ENFORCE_NATIVE_R4
~~~

Baseline 0.6.10: the existing Go/TS and hidden Edge cases pass. The new strict case expects a 1024-bin native overview at a true 0.711 Hz for a 1440.950s song whose measured coverage ends at 1440s, with `kind:"native-overview"` and `coverageMs` independent from total duration. The frozen 0.6.10 Go/TS validators reject this, and that Go bridge also forwards a wrong source ID which its renderer then rejects. The updated source passes the strict Go/Node fixtures and the production-renderer Edge smoke, including coverage and visually independent A/B. These are still offline results, not physical hardware acceptance.

Verify the physical supported producer separately when authorized: a real attached NH10 active track may have no safe exact row or may not expose real local display data. A passing offline fixture is not evidence that a streaming track, hidden deck, native high-resolution feed, or every device firmware provides the bytes. The three tested colors correspond to the native analysis channels in Studio; they do not assert pixel-identical proprietary on-device styling.

