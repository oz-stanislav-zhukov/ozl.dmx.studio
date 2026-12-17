Done. Summary of what was written:

**Round 1 (UI 0.5.2 core)**
- `styles/_colors.scss`: full NY27 token set (`#0c0714` bg, `#140d20`/`#1a1029` panels, `#38214f` borders, `#ab4ff4` accent, `#e8dff2`/`#a596b4` text) covering buttons, inputs, popups, menus, switches, tooltips, scrollbars; dark onColor `#150723` on the violet primary fill (>=4.5:1).
- `stores/appearance.ts`: `ThemeId` + `ny27`, `DEFAULTS.theme='ny27'`, one-time migration via `ozldmx.appearance.migrated` marker (`0.5.2-ny27`) that changes only the theme, keeps lang/effects/sidebar; user choice respected afterwards; all old themes kept.
- `styles/_panels.scss`: `.meter__fill` now `display:block` (the invisible-fill bug).

**Shared audio widgets** (`_meters.scss`, used by AudioPanel + Overview)
- `AudioMeters.vue`: level/bass/mid/high/hit segmented VU rows, level mapped to the same -72..0 dBFS axis, real values only.
- `AudioSpectrum.vue`: 16-band live bars resampled from `spectrum`, freq labels 60/250/1k/4k/16k from `spectrumHz` when present, approximate -72..0 dB scale note, honest fallback when spectrum is absent.
- `LevelHistory.vue`: labelled "Level history / История уровня", fixed 24 s window with seconds axis and dBFS [-72,0] grid, `performance.now()` timestamps, append only on new audio reference, gap >3 s clears trace and shows stale, no stretching.
- `SystemMonitor.vue`: gated (`connected` + `available` + `ageMs<=6000`) property grid CPU/load/mem/temp/disk/uptimes/version/model/age with n/a fallbacks, readiness chips (helper/audio/DMX/clock), real errors, plus the new EngineX Console link (`bridgeInfo.consoleURL`, target=_blank rel=noopener, tooltip about the deck-screen access code).

**Settings**: NY27 swatch added; Connection section got poll interval selector (100/200/500/1000 ms via `show.pollIntervalMs`/`setPollInterval`, labelled with real Hz, one-request note, no WebSocket claim), RTT and data age rows.

**Latest owner requests**
- `InputSensitivity.vue`: log slider -40..18 dB -> `audioGain=10^(dB/20)` clamped 0.01..8, shows dB, hint "analysis only, not playback volume, applied via Apply", saturation warning when any band >=0.98; used in Overview and AudioPanel. Gate kept; labels made distinct: "Analysis gain, dB" vs "Transient sensitivity" (RU/EN).
- `app/bekboes.ts` + `FixtureInspector.vue`: motor switch only for canonical BEKBOES DW-8BLL 18CH (`fixture.motionEnabled`, default off), disabled unless `capabilities.motorParking===1`, explains default parked state and physical validation; `OverviewPanel` shows a concise parked notice. No park-value or play/pause endpoints invented.
- i18n ru/en complete, en typed `typeof ru`; no long dashes; store/types untouched.

Not verified: I could not run the app or browser here; the UI references `spectrum/spectrumHz/system/motorParking/pollIntervalMs/consoleURL` per the primary contract you said has landed (the types.ts I last read predates it, so a typecheck run on your side is the remaining check).