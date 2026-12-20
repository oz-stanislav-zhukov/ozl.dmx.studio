# Manual fixture UI integration

`ManualFixturesPanel.vue` and `FixtureControlMode.vue` are tested entry points for
a single operator control adapter. The local «Ручной DMX» / Manual DMX tab stays
visible even with an older helper. In that case it is a read-only view.
A fixture's Auto/Manual switch requires authoritative matching applied patch
and ownership. The separate operator-web gateway is unchanged. QA never connects
to a real controller.

- Root/provider injects `createFixtureManualControl(transport)` with
  `fixtureManualKey`. Use one instance for the whole session, not one per tab.
  The panel and a control mounted by `<FixtureControlMode :target="target" />`
  then share confirmed mode, pending state and errors.
- Map only snapshots with `capabilities.fixtureManual === 1`. Use a controller's
  applied patch revision and exact `universe,address,profile`; never use the
  unsaved fixture draft as a command target. Convert each allowed real
  `ranges[field]` plus its confirmed `values[field]` into
  `fields[field] = { min, max, value }`. Owners map to `music` (follows applied
  show settings), `manual-self` (verified lease owner is this client) or
  `manual-other`. Treat missing/unknown ownership as unavailable for updates.
- Transport translates `{op,target,values?}` into the verified helper API,
  preserves the exact patch revision, and resolves `ok:true` only once the new
  authoritative snapshot is accepted. On conflicts and obsolete revisions,
  use bounded public error codes, not raw request/token strings. A stale or
  stopped helper cannot receive a UI command.
- Tokens are never input to these components. Studio's transport renews an
  acquired lease only while visible, connected and confirmed. Tokens are
  memory-only; stop, expiry, controller change, or loss of ownership clears
  them. This adds no status polling loop or output start.
- The Frame column is the actual computed DMX byte, not device feedback.
  The selected bank follows new frames before and after an edit. A held fader
  keeps its local position; releasing it sends at most one bounded update.
  Enter sends the typed byte; moving focus or switching a fixture does not send.
  No direct raw write, pan/tilt, laser, strobe, smoke or macro control is exposed.
- Independent Spider LED 1–8 and Master require verified `isolatedLightBytes`.
  Older helpers keep the Spider Master locked in this view because it also
  raises the eight LED bytes. Color and intensity limits come from the helper.
- With `manualChannelAudio:1`, exact intensity/RGBW roles can individually
  follow overall level, bass, mid or high. Select a source and use Show Apply.
  Stored bindings are tied to universe, fixture address, profile and field.
  They activate only during the chosen fixture's manual lease, with running
  output and fresh analyzer samples; absent signal returns to the retained
  manual byte. Stop/Blackout clears leases without deleting the binding.
  Nothing in this panel starts a tap, output, a lease after restart or a route.

Windows offline verification from repo root:

```powershell
node --test tests/manual-fixtures.test.mjs tests/manual-fixture-wire.test.mjs
node tests/manual-fixtures-ui-smoke.mjs
node tests/manual-fixtures-production-smoke.mjs <isolated-Vite-dist>
```

The Edge smoke uses an isolated build and mock, asserts zero API requests, and
exercises shared pending/ownership between the full panel and per-fixture toggle.
The production smoke also covers authoritative changes during a grab, switching
fixture during a pending write, saved sources and stale-safe readback.
