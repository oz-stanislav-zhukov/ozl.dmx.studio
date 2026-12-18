# ozl.dmx.studio

A web-based lighting and show control studio for **EngineX OS** (Numark), delivered as a single Windows executable. The application embeds a Vue 3 interface, a Go bridge, and an SSH tunnel to the existing DMX module on the player. Node.js is required only for development; the interface runs in a regular browser, with no Electron or WebView window.

> **Tested hardware:** this software was developed and tested against the **Numark MixStream Pro Go** running EngineX OS. It has **not been tested on any other controller or platform**. Use at your own risk on untested devices.

## Requirements

- Windows with the OpenSSH client installed
- A Numark player running EngineX OS, reachable over SSH (Tailscale or LAN)
- The DMX helper installed on the player (custom build with lighting show support)

## Getting started

Close any console window of a previous panel version, then run `START.cmd` or `ozl.dmx.studio-v0.6.3.exe`. The browser opens at `http://127.0.0.1:17835`. Keep the console window open while the application runs. If the SSH connection drops, restart the application. Connection settings are stored in `connection.json` next to the executable; a backup copy is kept automatically.

## Engine OS (v0.6.3)

Open **Engine OS** in the left rail. Its original deck cards, stacked lanes, and right rail are unchanged. The button in the right rail shows or hides the bottom master mix with the helper's measured levels. The native FX strip is omitted; battery status is not exposed.

The decks follow real transport, played BPM, pitch, position and beat phase over the existing SSH connection. An offline or stale deck displays no data instead of paused. On the tested Mixstream the clock feed does not supply track titles or waveforms. The lanes show a real beat grid by default. For a waveform, click the deck's title row and choose the same audio track from the PC. The file stays in the browser. It is marked **PC file · manual** and must be replaced or cleared when the track changes, as the clock does not verify its identity. The tab never controls playback, FX or DMX.

QA: `node --test QA/engine-telemetry.test.mjs QA/engine-wave.test.mjs`; `go test ./cmd/... ./internal/...`. With the bridge listening and stopped DMX, `node QA/engine-ui-smoke.mjs http://127.0.0.1:17835` exercises the preserved right rail and master mix toggle, live telemetry and (if there is a play position) the browser waveform in an isolated Edge profile.

## Fixture patch

| Fixture | Mode | Address |
|---|---|---|
| LED Mini Spider | 15CH | A001 |
| BEKBOES DW-8BLL | 18CH | A016 |

The BEKBOES profile is based on the owner's own measurements, not on the official manual. The Spider occupies channels 1-15, the BEKBOES channels 16-33. Auto-rotation, lasers, strobe and macros are disabled in the current profiles; reset is disabled on the Spider as well. Older user profiles are kept in the configuration for history but are not used in the patch.

## Music and lighting

The Sound section offers four modes: **Hybrid** combines the real Engine master audio tap with deck tempo, **Audio** follows the sound, **Beat** follows the rhythm, and **Off** returns manual control. The Balanced style changes scenes every 16 beats: movement, BEKBOES palettes and the eight LED groups of the Spider. Energetic, Ambient and Manual styles are also available. Low and high frequency bands drive the LED envelopes; beats add a small white accent. Motor movement is kept separate from audio pulsation. In Audio and Hybrid modes, silence or stale audio data dims the master brightness.

Width and height set the movement limit; RGB and white set the color limit. Speed is the cycle length in beats: a larger value means a slower cycle. The show enforces a minimum cycle length and motor speed. The two moving fixtures run with different phases while sharing the same musical rhythm.

All changes are local first: **Apply** saves the configuration on the player, **Start Output** enables DMX. Run Blackout before changing addresses or profiles. There is no automatic Apply or Start. The output is left stopped after installation. The physical quality of the show must be verified by the owner under real music.

`show-config.json` is a snapshot of the installed configuration. It can be imported via File > Import Show and then applied. The working configuration is stored on the player; the file next to the executable is never loaded automatically. Profiles are embedded in the executable; the `profiles` folder extends the catalog with JSON files. Profile import and export support a single profile or a collection.

## Build and recovery

`scripts/build.ps1` builds the Vue frontend, embeds the assets and produces the executable. The DMX helper sources are in `controller-helper`, with the original licenses preserved. The NH10 target requires a static Linux ARMv7 build. Do not modify the player firmware or Engine OS for the panel.

Backups of the previous helper, show.json and sources on the player are kept under `/data/enginex/mods-state/dmx-studio/backups/`. To roll back: stop DMX first, then the helper lifecycle, restore the binary and show.json from the backup folder, and start only the DMX helper. The old helper does not understand the new profile sources, so restore the configuration together with the binary.

Verification records and acceptance limits: `QA/verification.md` and the per-version files in `QA/`.

## Features (0.5.x - 0.6.0)

- **Overview** as the default screen with both decks, real master mix indicators, and live status; stale data is shown as unknown, never fabricated
- Rail-only navigation, Ctrl+B toggles the fixture sidebar, inspector inside the fixtures page
- BEKBOES pan (global channel 16) is capped at 235 in DMX; the fixture's built-in standalone program is not affected by this cap
- Motor acceleration limiting and 8-bit jitter suppression; motors are parked by default and must be enabled explicitly in the fixture inspector
- 16-band real-time spectrum analysis and a 24-second loudness history; analysis gain adjustable from -40 to +18 dB (does not change music volume)
- Operator panel: CPU, load, memory, temperature, free disk, uptime, player model and EngineX version
- Poll interval setting 100-1000 ms (default 200 ms, limited by actual RTT)
- Built-in **EngineX console** button opens the stock Numark console over the same SSH at `http://127.0.0.1:27880`; the access code is shown on the deck under Settings > About. Stock authentication is kept; no automatic playback actions
- **Music show program** (0.6.0): heuristic break/groove/build/drop detection from audio energy, with explicit opt-in for lasers, LED strobe and yellow strobe (all off by default)
- Blackout extinguishes lights and effects while holding the last transmitted motor positions

## License and support

This is a private project. The DMX helper sources in `controller-helper` retain their original licenses.
