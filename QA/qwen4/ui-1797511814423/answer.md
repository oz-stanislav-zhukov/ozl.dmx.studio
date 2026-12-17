## Implementation report

All files below were actually written to disk under `F:/DJ Work/ozl.dmx.studio/web`. `src/services/*` and `src/stores/show.ts` were not touched (primary-owned; `show.ts` is still pending from primary, so panels will typecheck only after it lands).

### Created

**Entry/config**
- `index.html`, `vite.config.ts` (dev proxy `/api -> http://127.0.0.1:17835`, no origin override), `src/main.ts` (Pinia + vue-i18n + vue-tippy directive with `ozl` tooltip theme), `src/vite-env.d.ts` (+ `window.__uiToast` typing).

**State/i18n**
- `src/stores/appearance.ts`: theme/lang/reduceMotion/materialClick/sidebar, persisted to `ozldmx.appearance`; writes `data-theme`, `data-ui-motion`, `data-ui-ripple` on `<html>`.
- `src/i18n/`: `ru.ts` (default), `en.ts`, `index.ts` (locale bootstrapped from the same storage key). No hardcoded UI sentences except proper-noun theme names.

**Shell** (`app/*`)
- `App.vue`: grid shell (menubar / rail / sidebar / tabs+panel / statusbar), store `start()/dispose()` on mount/unmount, file import/export via hidden inputs and Blob download, revert, global shortcuts (Ctrl+S apply, Ctrl+, settings, Ctrl+B sidebar, `?` help), panel visibility toggles, toast host.
- `components/app/MenuBar.vue` (hover-switch menus: File/View/Help, all items functional), `ActivityRail.vue`, `StatusBar.vue` (connection dot, RTT, running state, clock with stale hint, dirty/message + dismiss via `clearAction`, VERSION), `SidebarTree.vue` (U-grouped patch tree), `FixtureInspector.vue` (edits draft fixture only).

**Panels** (`components/*`)
- `console/ConsolePanel.vue`: master/RGB + chip, movement (16-bit pan/tilt/width/height), timing, transport (Apply / Start output / Blackout as separate explicit actions, revert), smoke **hold-only** button bound to pointerdown/up/cancel/lostcapture + Enter/Space + blur/visibility release, disabled per contract (`connected && status.running && status.config.smokeArmed && !busy`).
- `fixtures/FixturesPanel.vue`: editable patch table, add form, profile import, context-menu remove, BEKBOES pending notice (A016 reserved, no fake fixture).
- `outputs/OutputsPanel.vue`: read-only route table + JSON editor entry.
- `audio/AudioPanel.vue`: mode/gain/gate/sensitivity draft edits + real `audioView` meters (level/bass/mid/high/hit), explicit unavailable/disabled states, nothing simulated.
- `monitor/MonitorPanel.vue`: 2D stage SVG (draft positions, pan/tilt beam hint, click-to-select) + 512 real DMX cells from `status.frames` only, with empty states.

**Dialogs**
- `dialogs/SettingsModal.vue` (appearance/themes/language/effects/shortcuts/connection/about sections), `dialogs/JsonModal.vue` (outputs/patch via `setJSON`, parse errors shown inline).

**Styles** (split, SCSS, token-driven from copied `_colors.scss`/`_variables.scss`): `main.scss`, `_base`, `_controls`, `_overlays`, `_shell`, `_sidebar`, `_panels`, `_details`. Compact density (13px, 26px controls, 4/6/8/12/16/20/24/32 scale), `.2s` base / `0s` hover, active scale on all clickables, styled 5px scrollbars, user-select none with copyable exceptions, tippy theming.

### Mechanical fixes performed on copied donor files
- `shared/ui/interactions.ts`: removed system `prefers-reduced-motion` (replaced with own `data-ui-motion="reduced"` check); Material Click changed from opt-out to **opt-in** (`data-ui-ripple="on"` set only by the appearance setting).
- `shared/ui/UIModal.vue`: moved the per-instance `openStack` to module scope (donor bug: stacking depth never shared), added focus restore to the previously focused element, Tab focus trap on the top-most modal, removed `prefers-reduced-motion` from close timing.

### Not done / notes
- No browser run was possible here (no execution tools); visual QA at 1920x1080/1366x768/375, both themes, keyboard and "Меньше анимаций" on/off still needs a real `npm run dev` pass by the orchestrator.
- No hardware/network calls anywhere; output was never started. BEKBOES appears only as the reserved-address notice.
- `package.json` deps kept as-is (`vue-router` unused, left in place per "keep dependencies").