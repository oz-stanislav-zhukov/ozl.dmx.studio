# Verification 2026-12-17

- Vue typecheck + production build; Go EXE embeds actual Vue assets.
- Go internal bridge/tunnel tests and vet passed. Covers loopback/Host/Origin, request length/errors, assets and tunnel arguments.
- Logic/store checks passed: real clock interpolation/pause/stale, config numeric/overlap validation, unknown fields, old-helper compatibility, pre-load edits, Apply races, serialized actions, stale GET rejection and smoke release ordering.
- Complete dmx-studio package tests cross-compiled and executed on Numark ARMv7 in `/tmp/ozldmx-show-qa`, no output adapters opened. All passed. Covers new profiles, protected channels zero, capped motor speed, distinct fixture phases/palettes, phrase patterns, silent/stale audio, manual compatibility, white zero cap, negative seek, slower cycle setting and panel bounds.
- Helper built Linux ARMv7 without CGO and installed with previous binary/config/source backup. Real GET confirms lightingShow=1, two correct profiles at A001/A016, balanced/hybrid, output stopped. Audio tap reports source Engine master tap (silent during verification).
- Browser checked menu/Escape, dark/light, modal appearance, 375px viewport and default desktop, fixture list and real show-style selector. No console errors observed. Actual EXE used alternate loopback ports for read-only hardware status. Mock-only Start/Blackout log contains exactly these explicit actions; no startup action.
- Fixed review findings: missing color token stylesheet, overflowing intrinsic grid row hiding menu, duplicate transport buttons, invalid script-setup export, wrong movement dt scaling, uncapped white accent, panel slew/extent, negative phrase indexing and profile collection import.
- No physical Start, lasers, smoke or strobe tested. Owner must judge movement orientation, brightness and musical appearance under playback. No vendor-certified BEKBOES manual was used; map comes from owner measurements.
