import type { EngineDeck } from './engineTelemetry'
import type { Envelope } from './engineWave'

export type AssetKind = 'artwork' | 'waveform' | 'detail'
export interface DeckMark {
  kind: 'cue' | 'saved' | 'active'
  slot: number
  ms: number
  endMs: number
  color: string
}
export interface DeckStems {
  available: boolean
  channels: { on: boolean | null; color: string | null }[]
}
export interface EngineMedia {
  marks?: DeckMark[]
  stems?: DeckStems
  streamWave?: boolean
  deck: number
  sourceId: string
  generation: string
  epoch?: string
  title: string | null
  artist: string | null
  key: string | null
  deckColor: string | null
  service?: string // 'library' or a streaming service, as Engine names it
  durationMs: number | null
  artwork: boolean
  waveform: boolean
}
export const MAX_ART_BYTES = 1 << 20
export const MAX_WAVE_BYTES = 2 << 20
const MAX_WAVE_BINS = 180000
const MAX_DURATION_MS = 21600000
// Track identity refreshes ~every 1.3 s on the console; see enginePresentation.
export const MEDIA_FRESH_MS = 10000 // mobile internet: RTT up to ~5 s
const freshLimitMs = MEDIA_FRESH_MS
const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)
const object = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)
const generationOK = (x: unknown): x is string => typeof x === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(x)
const deckOK = (x: unknown): x is number => finite(x) && Number.isInteger(x) && x >= 1 && x <= 4
const durationOK = (x: unknown): x is number => finite(x) && x > 0 && x <= MAX_DURATION_MS
const deckRGB = (x: unknown): string | null => typeof x === 'string' && x.length === 7 && /^#[0-9a-f]{6}$/i.test(x) ? x.toLowerCase() : null
const text = (x: unknown, max: number) => typeof x === 'string' ?
  Array.from(x.slice(0, max * 2).replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '').trim()).slice(0, max).join('') || null : null

function performanceData(entry: Record<string, unknown>) {
  const out: Pick<EngineMedia, 'marks' | 'stems'> = {}
  if (Array.isArray(entry.marks)) {
    const marks: DeckMark[] = []
    const limit = durationOK(entry.durationMs) ? entry.durationMs + 250 : MAX_DURATION_MS
    for (const m of entry.marks.slice(0, 17)) {
      if (!object(m) || !finite(m.ms) || m.ms < 0 || m.ms > limit || !finite(m.slot) || !Number.isInteger(m.slot)) continue
      const kind = m.kind
      if (kind !== 'cue' && kind !== 'saved' && kind !== 'active') continue
      if (kind === 'active' ? m.slot !== 0 : m.slot < 1 || m.slot > 8) continue
      const endMs = kind === 'cue' ? m.ms : m.endMs
      if (!finite(endMs) || endMs < m.ms || endMs > limit) continue
      marks.push({ kind, slot: m.slot, ms: m.ms, endMs, color: deckRGB(m.color) ?? (kind === 'active' ? '#31eb77' : '#dce4ef') })
    }
    out.marks = marks
  }
  const s = entry.stems
  if (object(s) && typeof s.available === 'boolean') {
    const channels = Array.isArray(s.channels) ? s.channels.slice(0, 4).map(c => ({
      on: object(c) && typeof c.on === 'boolean' ? c.on : null,
      color: object(c) ? deckRGB(c.color) : null,
    })) : []
    out.stems = { available: s.available, channels }
  }
  return out
}

export interface EngineMediaObservation {
  ref: EngineMedia
  ageMs: number
  artwork: boolean | null
  waveform: boolean | null
}

export function engineMediaObservations(
  raw: unknown, elapsedMs: number, accepts: (deck: number, sourceId: string) => boolean,
): Record<number, EngineMediaObservation> {
  if (!object(raw) || !Array.isArray(raw.decks) || raw.decks.length > 16 ||
      !finite(elapsedMs) || elapsedMs < 0 || elapsedMs >= freshLimitMs) return {}
  const out: Record<number, EngineMediaObservation> = {}
  const seen = new Set<number>()
  for (const entry of raw.decks) {
    if (!object(entry) || !deckOK(entry.deck) || !generationOK(entry.generation) ||
        !finite(entry.ageMs) || entry.ageMs < 0 || entry.ageMs + elapsedMs >= freshLimitMs) continue
    if (typeof entry.sourceId !== 'string' || !accepts(entry.deck, entry.sourceId)) continue
    if (seen.has(entry.deck)) {
      delete out[entry.deck] // multiple fresh current generations are ambiguous
      continue
    }
    seen.add(entry.deck)
    out[entry.deck] = {
      ageMs: entry.ageMs,
      artwork: typeof entry.artwork === 'boolean' ? entry.artwork : null,
      waveform: typeof entry.waveform === 'boolean' ? entry.waveform : null,
      ref: { ...performanceData(entry), deck: entry.deck, sourceId: entry.sourceId, generation: entry.generation,
        title: text(entry.title, 200), artist: text(entry.artist, 160), key: text(entry.key, 16),
        deckColor: deckRGB(entry.deckColor),
        ...(typeof entry.service === 'string' && /^[a-z0-9]{1,32}$/.test(entry.service) ? { service: entry.service } : {}),
        durationMs: durationOK(entry.durationMs) ? entry.durationMs : null,
        ...(entry.streamWave === 'ready' || entry.streamWave === 'overview' ? { streamWave: true } : {}),
        artwork: entry.artwork === true, waveform: entry.waveform === true },
    }
  }
  return out
}

// Legacy consumers still require the same fresh deck/source clock match.
export function engineMedia(raw: unknown, decks: EngineDeck[], elapsedMs: number): Record<number, EngineMedia> {
  const sameClock = (id: number, sourceId: string) =>
    !!sourceId && decks.some(deck => deck.id === id && deck.live && !deck.clockOnly && deck.sourceId === sourceId)
  return Object.fromEntries(Object.entries(engineMediaObservations(raw, elapsedMs, sameClock)).map(([id, row]) => [id, row.ref]))
}

export function mediaAssetPath(ref: Pick<EngineMedia, 'deck' | 'generation'>, kind: AssetKind | 'console'): string | null {
  if (!deckOK(ref.deck) || !generationOK(ref.generation) || (kind !== 'artwork' && kind !== 'waveform' && kind !== 'detail' && kind !== 'console')) return null
  return '/api/engine-media/' + ref.deck + '/' + ref.generation + '/' + kind
}

// Wire bins are uint8 amplitudes (0..255); native overview can end before the track.
// EngineX may provide only real low/mid/high analysis via packed RGB bytes. It
// can supply display peaks without making up RMS or reusing master mix data.
export function normalizeWaveform(raw: unknown, ref: EngineMedia): Envelope | null {
  if (!object(raw) || raw.version !== 1 || raw.deck !== ref.deck || raw.generation !== ref.generation || raw.sourceId !== ref.sourceId ||
      raw.encoding !== 'uint8' || !durationOK(raw.durationMs) || !finite(raw.binsPerSecond) ||
      raw.binsPerSecond <= 0 || raw.binsPerSecond > 160) return null
  const duration = raw.durationMs / 1000, binsPerSecond = raw.binsPerSecond
  const nativeOverview = raw.kind === 'native-overview'
  let coverage = duration
  if (nativeOverview) {
    if (raw.sourceId !== 'local:' + ref.deck || ref.durationMs === null ||
        Math.abs(ref.durationMs - raw.durationMs) > 250 || !finite(raw.coverageMs) || raw.coverageMs <= 0 ||
        typeof raw.bands !== 'string' || raw.peaks !== undefined || raw.rms !== undefined) return null
    if (Math.abs(raw.coverageMs - raw.durationMs) > 100 &&
        Math.abs(raw.coverageMs - Math.floor(duration) * 1000) > 0.125) return null
    coverage = raw.coverageMs / 1000
  } else {
    if (raw.kind !== undefined || raw.coverageMs !== undefined || binsPerSecond < 1) return null
    if (ref.durationMs !== null && Math.abs(ref.durationMs - raw.durationMs) > Math.max(250, 1000 / binsPerSecond)) return null
  }
  const spannedBins = coverage * binsPerSecond
  const expected = Math.ceil(spannedBins)
  const saneLength = (n: number) => n >= 2 && n <= MAX_WAVE_BINS && Math.abs(n - expected) <= 1
  if (expected < 2 || expected > MAX_WAVE_BINS) return null

  let bands: [Float32Array, Float32Array, Float32Array] | undefined
  if (raw.bands !== undefined) {
    if (typeof raw.bands !== 'string' || raw.bands.length > MAX_WAVE_BINS * 4 || !/^[A-Za-z0-9+/]+$/.test(raw.bands)) return null
    let bytes: string
    try { bytes = atob(raw.bands) } catch { return null }
    const n = bytes.length / 3
    if (!Number.isInteger(n) || !saneLength(n) || nativeOverview && Math.abs(n - spannedBins) > n * 1e-6) return null
    bands = [new Float32Array(n), new Float32Array(n), new Float32Array(n)]
    for (let i = 0; i < n; i++) {
      bands[0][i] = bytes.charCodeAt(i * 3) / 255
      bands[1][i] = bytes.charCodeAt(i * 3 + 1) / 255
      bands[2][i] = bytes.charCodeAt(i * 3 + 2) / 255
    }
  }

  const rawPeaks = raw.peaks
  if (rawPeaks !== undefined && (!Array.isArray(rawPeaks) || !saneLength(rawPeaks.length))) return null
  if (!Array.isArray(rawPeaks) && !bands) return null
  const n = Array.isArray(rawPeaks) ? rawPeaks.length : bands![0].length
  if (bands && bands[0].length !== n) return null
  const floats = (values: unknown): Float32Array | null => {
    if (!Array.isArray(values) || values.length !== n) return null
    const out = new Float32Array(n)
    for (let i = 0; i < n; i++) {
      const v = values[i]
      if (!finite(v) || !Number.isInteger(v) || v < 0 || v > 255) return null
      out[i] = v / 255
    }
    return out
  }
  const peaks = Array.isArray(rawPeaks) ? floats(rawPeaks) :
    Float32Array.from(bands![0], (low, i) => Math.max(low, bands![1][i]!, bands![2][i]!))
  const rms = raw.rms === undefined ? undefined : floats(raw.rms)
  if (!peaks || rms === null) return null
  return { duration, binsPerSecond, peaks, rms, bands,
    ...(nativeOverview ? { kind: 'native-overview' as const, coverage } : {}) }
}

function big16(b: Uint8Array, i: number) { return b[i]! * 256 + b[i + 1]! }
function dimensionsOK(w: number, h: number) { return w >= 1 && h >= 1 && w <= 2048 && h <= 2048 }
export function validArtwork(bytes: Uint8Array, mime: string): boolean {
  if (bytes.length < 24 || bytes.length > MAX_ART_BYTES) return false
  if (mime === 'image/png') {
    const png = [137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]
    if (!png.every((x, i) => bytes[i] === x)) return false
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    return dimensionsOK(v.getUint32(16), v.getUint32(20))
  }
  if (mime !== 'image/jpeg' || bytes[0] !== 255 || bytes[1] !== 216) return false
  for (let i = 2; i + 10 <= bytes.length;) {
    if (bytes[i++] !== 255) return false
    while (bytes[i] === 255) i++
    if (i + 8 > bytes.length) return false
    const marker = bytes[i++]!
    if (marker === 0xda || marker === 0xd9) break
    const segment = big16(bytes, i)
    if (segment < 2 || i + segment > bytes.length) return false
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      return segment >= 8 && dimensionsOK(big16(bytes, i + 5), big16(bytes, i + 3))
    }
    i += segment
  }
  return false
}
