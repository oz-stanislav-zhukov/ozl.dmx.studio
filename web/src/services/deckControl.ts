import { reactive, ref, watch } from 'vue'
import { deckControlAction } from './api'

// Deck control from the Engine OS tab (0.6.36). The helper sends the
// console panel's own MIDI messages to Engine (Play, crossfader, channel
// faders) and seeks through the MIDI Mapper bridge. Nothing here runs on
// its own: every request comes from an owner click or drag, and only while
// the tab is unlocked. The lock starts closed on every launch.
export type DeckOp = 'play' | 'crossfader' | 'volume' | 'seek'

export const deckControlUnlocked = ref(false)

// The console faders have no motor: after Studio moves a fader the next
// touch of the physical one jumps back to where it stands. Opt-in only.
const FADERS_KEY = 'ozldmx.deckFaders'
function storedFaders(): boolean {
  try { return localStorage.getItem(FADERS_KEY) === '1' } catch { return false }
}
export const deckFadersEnabled = ref(storedFaders())
watch(deckFadersEnabled, on => { try { localStorage.setItem(FADERS_KEY, on ? '1' : '0') } catch { /* private mode */ } })

export const deckControlError = ref('')
// Keys with a request on the wire (play:1, seek:2, crossfader ...), for the UI.
export const deckBusy = reactive(new Set<string>())

type Job = { op: DeckOp; deck?: number; value?: number }
const queued = new Map<string, Job>()
const MIN_GAP_MS = 120 // a drag sends at most ~8 seeks / fader moves a second

export function canSend(op: DeckOp): boolean {
  return deckControlUnlocked.value && (op === 'play' || op === 'seek' || deckFadersEnabled.value)
}

// One request in flight per control; while it travels only the newest
// value waits, so a slow link never builds a queue of old positions.
export function sendDeck(op: DeckOp, deck?: number, value?: number) {
  if (!canSend(op)) return
  if (value !== undefined && (!Number.isFinite(value) || value < 0 || value > 1)) return
  const key = op + ':' + (deck ?? 0)
  if (deckBusy.has(key)) {
    if (op !== 'play') queued.set(key, { op, deck, value }) // never a second Play toggle
    return
  }
  void run(key, { op, deck, value })
}

async function run(key: string, job: Job) {
  deckBusy.add(key)
  const started = performance.now()
  try {
    await deckControlAction({ action: 'deck-control', op: job.op, deck: job.deck, value: job.value })
    deckControlError.value = ''
  } catch (e) {
    deckControlError.value = e instanceof Error ? e.message : String(e)
    queued.delete(key)
  }
  const next = queued.get(key)
  queued.delete(key)
  if (next && canSend(next.op)) {
    setTimeout(() => { deckBusy.delete(key); void run(key, next) }, Math.max(0, MIN_GAP_MS - (performance.now() - started)))
  } else {
    deckBusy.delete(key)
  }
}

watch(deckControlUnlocked, open => { if (!open) queued.clear() })
