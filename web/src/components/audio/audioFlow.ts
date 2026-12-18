import type { AudioStatus, HelperStatus } from '../../services/types'

const modes = ['off', 'beat', 'audio', 'hybrid'] as const
const styles = ['manual', 'balanced', 'energetic', 'ambient'] as const
const stages = ['manual', 'beat', 'phrases', 'waiting', 'idle', 'break', 'groove', 'build', 'drop'] as const
const origins = ['local', 'peer', 'prolink', 'panel'] as const
const protocols = ['artnet', 'sacn', 'ftdi', 'udmx'] as const

function member<T extends string>(values: readonly T[], value: unknown): T | null {
  return typeof value === 'string' && values.includes(value as T) ? value as T : null
}

function bounded(value: unknown, lo: number, hi: number): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= lo && value <= hi ? value : null
}

function text(value: unknown, max: number): string {
  if (typeof value !== 'string') return ''
  return value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)
}

function universe(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 32768 ? value : null
}

// Unknown/partial route metadata is not evidence that a universe has no route.
function universeList(rows: unknown): number[] | null {
  if (!Array.isArray(rows)) return null
  const parsed = rows.map(row => universe(row?.universe))
  return parsed.every((n): n is number => n !== null) ? [...new Set(parsed)].sort((a,b) => a-b) : null
}

function frameList(frames: unknown) {
  if (!frames || typeof frames !== 'object' || Array.isArray(frames)) return []
  const found: { universe: number; complete: boolean }[] = []
  for (const [id, values] of Object.entries(frames)) {
    const n = /^\d{1,5}$/.test(id) ? universe(Number(id)) : null
    if (n === null || !Array.isArray(values) || values.length > 512) continue
    const count = values.filter(v => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 255).length
    if (count) found.push({ universe: n, complete: count === 512 })
  }
  return found.sort((a,b) => a.universe-b.universe)
}

type LinkState = 'loading' | 'offline' | 'live'
type InputState = LinkState | 'off' | 'beatOnly' | 'starting' | 'busy' | 'stale' | 'unavailable' | 'silent' | 'signal' | 'samples'
type ClockKind = 'deck' | 'manual' | 'fallback' | 'reference' | 'unknown'

export function autoStyle(value: unknown): 'ambient' | 'balanced' | 'energetic' {
  return value === 'ambient' || value === 'energetic' ? value : 'balanced'
}

export function audioFlow(status: HelperStatus | null, audio: AudioStatus | null, connected: boolean, loading: boolean) {
  const link: LinkState = connected && !!status ? 'live' : loading && !status ? 'loading' : 'offline'
  // Everything here describes the most recent applied helper state, never the draft.
  const current = link === 'live' ? status : null
  const config = current?.config
  const studioAuto = current?.capabilities?.studioAuto === 1 && config?.studioAuto === true &&
    current.studioAutoV1?.enabled === true
  const mode = studioAuto ? 'hybrid' : member(modes, config?.musicMode)
  // Studio Auto keeps the stored visual style (helper studioAutoValue); only
  // 'manual' has no meaning there and falls back to balanced.
  const style = studioAuto ? autoStyle(config?.showStyle) : member(styles, config?.showStyle)
  const program = studioAuto ? 'music'
    : config?.showProgram === 'music' || config?.showProgram === 'phrases' ? config.showProgram : null
  const tap = current ? audio : null
  const usesAudio = mode === 'audio' || mode === 'hybrid'
  const hasSamples = tap?.available === true && tap.enabled === true
    && !['off', 'stale', 'connecting', 'busy', 'unavailable'].includes(tap.state)
    && bounded(tap.ageMs, 0, 1500) !== null && mode !== 'off' && mode !== 'beat'
  let inputState: InputState = link
  if (current) {
    if (mode === 'off') inputState = 'off'
    else if (mode === 'beat') inputState = 'beatOnly'
    else if (tap?.state === 'stale') inputState = 'stale'
    else if (hasSamples) inputState = tap?.state === 'silent' ? 'silent' : tap?.state === 'listening' ? 'signal' : 'samples'
    else if (tap?.state === 'connecting') inputState = 'starting'
    else if (tap?.state === 'busy') inputState = 'busy'
    else if (tap?.state === 'off' && !usesAudio) inputState = 'off'
    else inputState = 'unavailable'
  }
  const source = text(tap?.source, 64)

  const clock = current?.clock
  const bpm = bounded(clock?.bpm, Number.MIN_VALUE, 999)
  let kind: ClockKind = 'unknown'
  if (clock?.source === 'deck') kind = 'deck'
  else if (clock?.source === 'manual') kind = studioAuto ? 'reference' : config?.followDeck === true ? 'fallback' : 'manual'
  const deckNum = bounded(clock?.deck, 1, 4)
  const deck = deckNum !== null && Number.isInteger(deckNum) ? deckNum : null
  // Use the reported helper snapshot as-is. Do not advance a beat locally
  // or present the transient detector as a tempo/confidence measurement.
  const rawBeat = clock?.beat
  const beat = kind === 'deck' && typeof rawBeat === 'number' && Number.isFinite(rawBeat)
    && rawBeat >= 0 && rawBeat < 4 ? Math.floor(rawBeat) + 1 : null

  const outputRoutes = universeList(config?.outputs)
  const patched = universeList(config?.patch)
  const unserved = outputRoutes !== null && patched !== null
    ? patched.filter(n => !outputRoutes.includes(n))
    : []
  const routes = Array.isArray(config?.outputs) ? config.outputs : null
  const routeKinds = routes ? [...new Set(routes.map(r => member(protocols, r?.protocol)).filter(p => p !== null))] : []
  const unknownTransport = !!routes?.some(r => member(protocols, r?.protocol) === null)

  return {
    link,
    mode,
    studioAuto,
    input: {
      state: inputState,
      source,
      master: source.toLowerCase() === 'engine master tap',
      hasSamples,
      db: hasSamples ? bounded(tap?.dbFS, -120, 0) : null,
      gate: current && (usesAudio || hasSamples) ? bounded(config?.audioGateDB, -80, -20) : null,
      hit: hasSamples ? bounded(tap?.hit, 0, 1) : null,
      sampleRate: hasSamples ? bounded(tap?.sampleRate, 8000, 192000) : null,
      error: inputState === 'busy' || inputState === 'unavailable' ? text(tap?.error, 200) : '',
    },
    clock: {
      kind,
      origin: kind === 'deck' ? member(origins, clock?.sourceOrigin) : null,
      bpm, beat, deck: kind === 'deck' ? deck : null,
      playing: kind === 'deck' && typeof clock?.playing === 'boolean' ? clock.playing : null,
      follows: studioAuto ? true : typeof config?.followDeck === 'boolean' ? config.followDeck : null,
    },
    show: {
      stage: member(stages, current?.showDirector?.stage),
      program,
      style,
      phraseBeats: bounded(studioAuto ? current.studioAutoV1?.showPhraseBeats : config?.showPhraseBeats, 4, 64),
    },
    output: {
      running: typeof current?.running === 'boolean' ? current.running : null,
      error: text(current?.error, 220),
      configured: routes?.length ?? null,
      routes: outputRoutes,
      protocols: routeKinds,
      unknownTransport,
      unserved,
      frames: frameList(current?.frames),
    },
  }
}

export type AudioFlowReport = ReturnType<typeof audioFlow>
