All files are written. Summary of the 0.5.1 repair:

**Menus / popups (round 1)**
- `app/MenuBar.vue`: dropdown panels now render via `Teleport to="body"` (fixed position), so menubar overflow can never clip them. Panels are measured after open and clamped with 6px margins, flip/clamp vertically, close on Escape (capture phase), outside pointerdown, and item pick. Hover-switch works only while engaged. Props changed from `panels` visibility map to `active` (View menu now navigates, marked with check).
- `shared/ui/UISelect.vue`: popup keeps trigger-width inline geometry (never `min-width:100%`, which became viewport width when teleported), clamped both axes, and now closes on scroll/resize/Escape/outside pointerdown with full listener cleanup.
- `shared/ui/UIContextMenu.vue`: clamps using the REAL measured rect (not estimated items×30) with 6px margins, closes on outside pointerdown, Escape, blur, scroll, resize; no browser contextmenu hijack inside the component itself.
- `styles/_controls.scss`: removed `min-width:100%` from `.ui-select-menu`; interaction layer got `inset:0; overflow:hidden; border-radius:inherit` and `currentColor` fallback tints so hover/ripple are actually visible.

**Material Click**
- Root cause: `vUIInteraction` was never registered. `main.ts` now registers `app.directive('interaction', vUIInteraction)` (single init, directive handles per-element dispose). Setting attr `data-ui-ripple` / `data-ui-motion` in `stores/appearance.ts` already matches `interactions.ts`; interactions.ts untouched, no duplicate listeners, no `prefers-reduced-motion`. Directive applied to rail buttons and toolbar buttons (opt-in controls only).

**Navigation / layout**
- `App.vue`: redundant `UITabStrip` removed; rail is the single section selector; default panel is new `overview`. Sidebar fixture click selects and opens the fixtures main panel (inspector lives there via existing `FixturesPanel`). Ctrl+B now works globally including inside ordinary controls, only `contenteditable` excluded, `preventDefault` always. Store safeguards (apply/start/blackout/revert, polling) untouched.
- `app/SidebarTree.vue`: inspector removed from sidebar; ellipsized names + address badges; full-width rounded universe buttons (no more square); context menu Select/Edit/Remove-from-draft with editable-text guard and Shift+F10 support.
- `app/ShowToolbar.vue`: ICON ONLY `bi bi-*` (check2, play-fill, power, arrow-counterclockwise), `aria-label` + `v-tippy` with RU/EN text incl. shortcut hints, red Blackout via `--color-error-text/border`.
- `styles/_shell.scss` / `_sidebar.scss`: fixed menubar panel styles, removed tab strip rules, compact sidebar/restyled inspector.

**Overview (honest telemetry)**
- `components/overview/OverviewPanel.vue`: two deck cards gated by `show.connected && decksAgeMs < 1500 && !deck.stale`; BPM 1 decimal, signed pitch, `m:ss.d` position, master/lead/playing/cue chips, 4 beat dots from real `beat` only. Unknown/stale/offline shows a clear "нет данных" state (or `deckError`), never fake values. Master mix multiband meters (level/bass/mid/high, dBFS) from `show.audioView`, plus rolling SVG history capped at 120 samples appended only on a new real audio snapshot (reference-guarded, no random bars). No playback controls, no hardware mutation.

**i18n**: `panels.overview`, `toolbar.*`, `overview.*`, `ctx.*` added in RU and EN (`en.ts` stays typed `typeof ru`). No new deps, no long dashes, no backend/store/types edits (contract already present in `services/types.ts`).

Not verified (no shell/browser here): build, tsc, and visual checks at 1920x1080/1366x768/375 in both themes. Please run the build; if `UIIcon` doesn't map `speedometer2`/`cursor`/`pencil` to `bi bi-*` classes, those three names are the only things to adjust.