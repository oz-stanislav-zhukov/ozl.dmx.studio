# 0.5.2 — 2026-12-17

Owner requested NY27 purple default, repaired meters, meaningful analyzer, selectable update rate, operator system information and minimal Numark control. Later reported saturation at louder playback and BEKBOES motor jitter. DMX was stopped immediately and remains stopped.

Qwen implemented UI/theme and reusable AudioMeters, AudioSpectrum, LevelHistory, InputSensitivity and SystemMonitor. Primary owns DSP, parking, telemetry, polling, tunnel and integration. NY27 is the default with one-time migration preserving language/effects/sidebar. Fixed meter span display, 0dB gain setter, misleading hit-based saturation warning, modal Escape/focus restoration and raw RTT formatting during review.

DSP now sends real 16-band logarithmic FFT energy (63Hz..16kHz, 1024-point stereo Hann windows, bounded update cadence). Separate channel FFTs preserve opposite-phase stereo. No PCM leaves the helper. Published spectrum slices are immutable copies. Normalization uses -72..0dB; analysis gain supports0.01..8. Current configured gain0.25 (-12dB), leaving playback volume unchanged. Transient sensitivity remains separate. History is raw master dBFS over a fixed24-second time window; it is not a waveform or per-deck spectrum.

BEKBOES canonical18CH motors default parked when motionEnabled is absent/false. Current patch retains last pre-stop positions133/135/123/121 on global16/17/20/21. Lighting remains rendered separately. Movement is explicit opt-in in fixture inspector; enabled BEK movement uses at least16 beats/cycle and at most16 coarse DMX counts/sec. Final pan235 cap retained in all modes. Onboard autonomous fixture programs cannot be changed by this cap. Hardware acceptance remains pending; no physical Start was used.

Helper reads /proc and /sys counters outside the render mutex every2seconds, publishes CPU, load, memory, max available thermal reading, /data free space, uptime, version and device-tree model. Cache age gates UI. No firmware, Engine settings, services or audio volume were changed.

Poll interval100/200/500/1000ms persists locally with one request at a time and existing action epochs. Actual rate is limited by RTT; no WebSocket/SSE claim. Current default200ms. A separate loopback-only SSH forward exposes existing EngineX Web Console on localhost27880 (CLI -console-port); credentials/access code remain handled by its own login page. No authentication bypass, arbitrary command proxy or invented playback API.

Validation:
- Full dmx-studio package tests executed on Numark ARMv7 without opening output adapters; passed. New coverage: spectral frequency/anti-phase/gain/immutability and parked axes across manual/beat/audio/hybrid. Existing motor/cap/profile/audio tests retained.
- Go internal tests + vet passed; Vue production build/typecheck passed; logic/store tests passed, including valid/invalid polling intervals and existing action/Flash/stale invariants.
- Actual helper status:16 FFT bands, live system metrics, gain0.25, motionEnabled=false, running=false. Backup: /data/enginex/mods-state/dmx-studio/backups/analyzer-system-20261217-v052.
- Browser actual EXE checked: NY27 default, visible segmented meters/spectrum/history, system data, gain draft at0dB then reverted without Apply,100ms poll selection then reset200ms, parked inspector, no console errors. Console tunnel showed its normal access-code login form; no login/playback action performed. Final modal Escape retested and closed correctly.
