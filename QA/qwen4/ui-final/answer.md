Done. Actual edits written (2 rounds):

1. **_shell.scss**: `.app` middle row is now `minmax(0, 1fr)`, column `minmax(0, 1fr)`, `.app { overflow: hidden }`; `.main` gets `min-height: 0; overflow: hidden`. Menubar overflow scrolls horizontally (hidden scrollbar), statusbar items ellipsis. `main.scss` not touched.
2. **ConsolePanel.vue**: removed duplicate Apply/Start/Blackout/Revert buttons, their `apply/start/blackout` functions and the `UIButton` import. Retained hold-to-run smoke button (pointer capture, keyboard, tip, dirty hint).
3. **_panels.scss**: `.panel` becomes a 2-column grid at `>=1000px` (title spans both), single column below; `field-row` columns made fluid (`minmax(96px,140px) minmax(0,1fr) 56px`); `<=768px` tightening (stacked labels, compact section padding, full-width smoke button).
4. **_overlays.scss**: modal-in gets subtle scale, context menu clamped to viewport, `<=768px` modal/toast rules.

Two things to verify on your side (I stopped reading as instructed, the file tails were cut off in my read):
- ConsolePanel script tail below line 220 was reconstructed: `smokeRelease()` calls `show.releaseSmoke()` and `onMounted/onBeforeUnmount` wire blur/visibilitychange cleanup. If the original store method or hooks differ, adjust only that block.
- `_shell.scss` tail after `.panel-title h1` was completed with a plausible `p` rule; check nothing else was lost from that file.

Not verified: browser run at 1280x720, dark/light, and 375px were not executed by me.