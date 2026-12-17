Done. Files written:

**New: `components/dialogs/ConnectionSettings.vue` (~247 lines)**
- Imports exactly the contract from `../../services/connection` (types + getConnection/saveConnection/testConnection/reconnectConnection/defaultConnection). No services/store/types/Go touched.
- One GET on mount only; state refreshes only after explicit save/reconnect. No timers, no autosave, draft never replaced by refresh.
- Main grid: host (Tailscale IP/MagicDNS, `i` tooltip: no passwords, keys/agent), SSH user, SSH port. Client validation (required host/user, integer ports 1-65535), Save disabled while dirty=false/invalid/busy.
- Status row (connected badge, unsaved marker, backend `error`), active-vs-saved mismatch notice, `restartRequired` notice, copyable `configPath` (clipboard + execCommand fallback, 1.5s check state).
- **Reconnect warning** below actions: "Reconnect reloads the panel and drops unsaved show edits." (RU/EN), covering the service's browser reload for stale-device DMX drafts.
- "Check connection" runs `testConnection` on the **draft**, never the stale saved host; diagnostics errors go to a separate `diagError` line and never overwrite the form.
- Skeleton on first load, load-error block with retry so settings stay reachable when SSH is down.

**Split children**
- `ConnectionAdvanced.vue` (85 lines): collapsed advanced section (tunnel local/remote, console switch + conditional ports, webAddress loopback hint, timeout, keepalive interval/count), `v-model` config + `errors` prop.
- `ConnectionDiagnostics.vue` (56 lines): dns/tailscale/ssh/helper rows with ok/fail/skipped icons, details (`is-selectable`), `latencyMs` shown as latency only when present, `durationMs` labeled "check duration", checkedAt timestamp.
- `connection-styles.scss` (314 lines): adjacent shared styles, imported once by the parent; theme tokens only, compact 13/12px, dense 8px-padded rows.

**SettingsModal.vue**: connection tab keeps poll selector, RTT and data-age rows; the hardcoded `127.0.0.1:17834`/bridge-only host/bridge/webAddress/tunnel rows and the fake refresh button are replaced by `<ConnectionSettings />`. Polling settings and all other tabs untouched; Escape/modal behavior unchanged.

**i18n**: full `connection.*` block appended in ru.ts and en.ts (en keeps `typeof ru` parity), plus `common.ms`. No hardcoded strings, no long dashes.

**For primary build review (I did not run it)**: verify `@use './connection-styles.scss' as *;` compiles with your sass config (if `@import` is the project norm, swap that one line), and that `UIIcon name="clipboard"` fallback to `bi-clipboard` is fine. I have not visually checked in a browser (dark/light, 375px) since the service contract just landed; the two-column `conn-grid` collapses label/control columns at narrow widths only via the 200px label column, worth a glance at 375.