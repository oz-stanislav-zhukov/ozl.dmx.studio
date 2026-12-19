import { isManualAudioSource, type ManualSourceChoice } from '../manualChannelAudio'

// A bind is one key with a scenario for switching on and one for switching off.
export type BindMode = 'hold' | 'toggle' | 'once'
export type BindTrigger = { kind: 'midi'; note: number } | { kind: 'key'; code: string }
export type BindPart = 'on' | 'off'
export type ChannelWish = 'auto' | 'toggle' | ManualSourceChoice
export type BindStep =
  | { kind: 'mode'; fixture: string; value: 'auto' | 'manual' | 'toggle' }
  | { kind: 'channel'; fixture: string; channel: number; value: ChannelWish }
  | { kind: 'look'; fixture: string; look: string } // empty look: back to the music
  | { kind: 'fader'; fixture: string; channel: number; from: number | null; to: number; ms: number; velocity: boolean; together: boolean }
  | { kind: 'preset'; fixture: string; values: number[]; ms: number; together: boolean }
  | { kind: 'wait'; ms: number }
  | { kind: 'play'; bind: string; part: BindPart; together: boolean }
// direct: only when the owner pressed this bind, skipped when another bind plays it.
export type BindItem = BindStep & { id: string; direct?: boolean }
export interface Bind {
  id: string
  name: string
  trigger: BindTrigger | null
  mode: BindMode
  loop: boolean // repeat the "on" scenario while the bind is on
  on: BindItem[]
  off: BindItem[]
}

export const MAX_BINDS = 64
export const MAX_STEPS = 64
export const MAX_MS = 600_000
const STORE = 'ozldmx.binds'

export const newId = () => crypto.randomUUID()
export const fixturePlace = (t: { universe: number; address: number; profile: string }) => t.universe + ':' + t.address + ':' + t.profile

const record = (v: unknown) => v !== null && typeof v === 'object' ? v as Record<string, unknown> : null
const whole = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max
const text = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max

function readStep(raw: unknown): BindItem | null {
  const step = readAction(raw)
  return step && record(raw)?.direct === true ? { ...step, direct: true } : step
}
function readAction(raw: unknown): BindItem | null {
  const s = record(raw)
  if (!s) return null
  const id = text(s.id, 64) ? s.id : newId()
  const together = s.together === true
  const ms = whole(s.ms, 0, MAX_MS) ? s.ms : 0
  if (s.kind === 'wait') return { id, kind: 'wait', ms }
  if (s.kind === 'play') return text(s.bind, 64) ? { id, kind: 'play', bind: s.bind, part: s.part === 'off' ? 'off' : 'on', together } : null
  if (!text(s.fixture, 240)) return null
  const fixture = s.fixture
  if (s.kind === 'mode') return { id, kind: 'mode', fixture, value: s.value === 'manual' || s.value === 'toggle' ? s.value : 'auto' }
  if (s.kind === 'look') return { id, kind: 'look', fixture, look: text(s.look, 40) ? s.look : '' }
  if (s.kind === 'preset') {
    return Array.isArray(s.values) && s.values.length <= 512 && s.values.every(v => whole(v, 0, 255))
      ? { id, kind: 'preset', fixture, values: s.values, ms, together } : null
  }
  if (!whole(s.channel, 1, 512)) return null
  const channel = s.channel
  if (s.kind === 'channel') {
    const value = s.value === 'auto' || s.value === 'toggle' || isManualAudioSource(s.value) ? s.value : 'manual'
    return { id, kind: 'channel', fixture, channel, value }
  }
  if (s.kind !== 'fader' || !whole(s.to, 0, 255)) return null
  return { id, kind: 'fader', fixture, channel, from: whole(s.from, 0, 255) ? s.from : null, to: s.to, ms, velocity: s.velocity === true, together }
}

function readBind(raw: unknown): Bind | null {
  const b = record(raw)
  if (!b || !text(b.id, 64)) return null
  const t = record(b.trigger)
  const steps = (v: unknown) => Array.isArray(v) ? v.slice(0, MAX_STEPS).map(readStep).filter((s): s is BindItem => s !== null) : []
  return {
    id: b.id, name: typeof b.name === 'string' ? b.name.slice(0, 40) : '',
    trigger: t?.kind === 'midi' && whole(t.note, 0, 127) ? { kind: 'midi', note: t.note }
      : t?.kind === 'key' && text(t.code, 32) ? { kind: 'key', code: t.code } : null,
    mode: b.mode === 'hold' || b.mode === 'once' ? b.mode : 'toggle',
    loop: b.loop === true, on: steps(b.on), off: steps(b.off),
  }
}

export function loadBinds(): Bind[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(STORE) ?? '[]')
    return Array.isArray(raw) ? raw.slice(0, MAX_BINDS).map(readBind).filter((b): b is Bind => b !== null) : []
  } catch { return [] }
}
export function saveBinds(binds: readonly Bind[]) {
  try { localStorage.setItem(STORE, JSON.stringify(binds)) } catch { /* lasts until restart */ }
}

// The scenario that undoes another one: what can be turned around is, the rest is left out.
export function mirrorSteps(steps: readonly BindItem[]): BindItem[] {
  const out: BindItem[] = []
  for (const step of steps) {
    const id = newId()
    if (step.kind === 'mode') out.push({ ...step, id, value: step.value === 'auto' ? 'manual' : step.value === 'manual' ? 'auto' : 'toggle' })
    else if (step.kind === 'look') {
      if (step.look) out.push({ ...step, id, look: '' })
    } else if (step.kind === 'channel') {
      out.push({ ...step, id, value: step.value === 'auto' ? 'manual' : step.value === 'manual' ? 'auto' : step.value === 'toggle' ? 'toggle' : 'manual' })
    } else if (step.kind === 'fader') out.push({ ...step, id, from: null, to: step.from ?? 0, velocity: false })
    else if (step.kind === 'play') out.push({ ...step, id, part: step.part === 'on' ? 'off' : 'on' })
  }
  return out
}

export function copySteps(steps: readonly BindItem[]): BindItem[] {
  return steps.map(step => step.kind === 'preset' ? { ...step, id: newId(), values: [...step.values] } : { ...step, id: newId() })
}
