import type { DeckStatus, HelperStatus } from './types'

// Only project controller samples. Never treat the manual DMX tempo as a deck.
const MAX_AGE_MS = 1500
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const validID = (v: unknown): v is number => finite(v) && Number.isInteger(v) && v >= 1 && v <= 4
const rank = (s: string) => s === 'local' ? 3 : s === 'peer' ? 2 : s === 'prolink' ? 1 : 0

export interface EngineDeck {
  id: number
  live: boolean
  source: string
  sourceId: string
  master: boolean
  lead: boolean
  cue: boolean
  playing: boolean | null
  bpm: number | null
  positionMs: number | null
  pitch: number | null
  msPerBeat: number | null
  phase: number | null // zero-based beat in this four-beat bar, including fractional part
  clockOnly: boolean
}

function empty(id: number): EngineDeck {
  return { id, live: false, source: '', sourceId: '', master: false, lead: false, cue: false,
    playing: null, bpm: null, positionMs: null, pitch: null, msPerBeat: null, phase: null, clockOnly: false }
}

function phaseOf(beat: unknown, bpm: number | null, playing: boolean, age: number) {
  if (!finite(beat)) return null
  // Display interpolation is bounded by freshness above. Pause holds the exact reported phase.
  const phase = beat + (playing && bpm !== null ? age * bpm / 60000 : 0)
  return ((phase % 4) + 4) % 4
}

export function deckPitchPercent(d: DeckStatus): number | null {
  if (d.source === 'prolink') return finite(d.pitch) ? d.pitch : null
  if (d.source !== 'local' && d.source !== 'peer') return null
  // EngineX clock omits pitch; the helper's numeric zero is not a fader reading.
  // Use the original and current BPM from this exact deck report, including Sync.
  if (!finite(d.bpm) || d.bpm <= 0 || !finite(d.currentBpm) || d.currentBpm <= 0) return null
  const percent = (d.currentBpm / d.bpm - 1) * 100
  return finite(percent) ? percent : null
}

function fromSample(d: DeckStatus, age: number): EngineDeck {
  const reportedPitch = finite(d.pitch) ? d.pitch : 0
  const bpm = finite(d.currentBpm) && d.currentBpm > 0 ? d.currentBpm :
    finite(d.bpm) && d.bpm > 0 ? d.bpm * (1 + reportedPitch / 100) : null
  const playing = d.cue === true ? true : typeof d.playing === 'boolean' ? d.playing : null
  const rate = bpm !== null && finite(d.bpm) && d.bpm > 0 ? bpm / d.bpm : 1 + reportedPitch / 100
  const positionValid = (d as DeckStatus & { positionValid?: unknown }).positionValid
  const position = d.source !== 'prolink' && positionValid !== false && finite(d.positionMs) && d.positionMs >= 0 &&
    (d.positionMs > 0 || positionValid === true) ? d.positionMs : null
  return {
    id: d.deck, live: true, master: d.master === true, lead: d.lead === true, cue: d.cue === true,
    playing, bpm, pitch: deckPitchPercent(d), source: d.source ?? '', sourceId: d.sourceId ?? '', clockOnly: false,
    // Old helpers encode absent positions as zero. A future explicit
    // validity mark can establish a real zero; never infer it from tempo.
    positionMs: position === null ? null : position + (playing === true && bpm !== null && rate > 0 ? age * rate : 0),
    msPerBeat: bpm !== null && bpm > 0 ? 60000 * rate / bpm : null,
    phase: phaseOf(d.beat, bpm, playing === true, age),
  }
}

// elapsedMs is monotonic browser time since the last successful response; helper cache age
// and source observation age come from the controller, not a comparison of two wall clocks.
export function freshDeckSamples(s: HelperStatus | null, connected: boolean, elapsedMs: number) {
  const rows = new Map<number, { sample: DeckStatus; age: number } | null>()
  if (!s || !connected || !finite(elapsedMs) || elapsedMs < 0 || elapsedMs >= MAX_AGE_MS || !Array.isArray(s.decks)) return rows
  for (const d of s.decks) {
    if (!d || !validID(d.deck)) continue
    if (!rows.has(d.deck)) rows.set(d.deck, null)
    const observed = d.observedAgeMs ?? 0
    if (s.deckError || d.stale || !finite(observed) || observed < 0 ||
        !finite(s.decksAgeMs) || s.decksAgeMs < 0) continue
    const age = s.decksAgeMs + observed + elapsedMs
    if (age >= MAX_AGE_MS) continue
    const prev = rows.get(d.deck)
    if (!prev || rank(d.source) > rank(prev.sample.source)) rows.set(d.deck, { sample: d, age })
  }
  return rows
}

export function engineDecks(s: HelperStatus | null, connected: boolean, elapsedMs: number): EngineDeck[] {
  const rows = new Map<number, EngineDeck>([[1, empty(1)], [2, empty(2)]])
  if (!s || !connected || !finite(elapsedMs) || elapsedMs < 0 || elapsedMs >= MAX_AGE_MS) return [...rows.values()]
  if (Array.isArray(s.decks)) {
    for (const [id, row] of freshDeckSamples(s, connected, elapsedMs)) {
      rows.set(id, row ? fromSample(row.sample, row.age) : empty(id))
    }
  } else if (!s.deckError && s.capabilities?.deckTelemetry !== 1) {
    // Legacy helper: only its selected, real EngineX deck clock is available.
    const c = s.clock
    if (c?.source === 'deck' && validID(c.deck) && finite(c.bpm) && c.bpm > 0) {
      const playing = typeof c.playing === 'boolean' ? c.playing : null
      rows.set(c.deck, { ...empty(c.deck), live: true, source: c.sourceOrigin ?? '', clockOnly: true,
        playing, bpm: c.bpm, msPerBeat: 60000 / c.bpm, phase: phaseOf(c.beat, c.bpm, playing === true, elapsedMs) })
    }
  }
  return [...rows.values()].sort((a,b) => a.id - b.id)
}

export function positionText(ms: number | null): string {
  if (!finite(ms)) return '—'
  const tenths = Math.floor(Math.abs(ms) / 100)
  return (ms < 0 ? '−' : '') + Math.floor(tenths / 600) + ':' +
    String(Math.floor(tenths / 10) % 60).padStart(2, '0') + '.' + (tenths % 10)
}
