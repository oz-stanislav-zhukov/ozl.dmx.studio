/** Read-only controller mixer positions. These are not measured audio levels. */
export interface EngineMixerReadings {
  readonly ch1: number | null
  readonly ch2: number | null
  readonly crossfader: number | null
  readonly crossfaderEnabled: boolean | null
}

const maxAgeMs = 1500
const unavailable: EngineMixerReadings = Object.freeze({
  ch1: null,
  ch2: null,
  crossfader: null,
  crossfaderEnabled: null,
})

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function age(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

function position(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1
    ? value
    : null
}

// A native sample's age at the bridge plus monotonic browser time/RTT is
// sufficient. Never compare clocks across hosts or use deck/audio levels
// as a fallback. Zero, false and a missing value have different meanings.
export function engineMixer(status: unknown, connected: boolean, elapsedMs: number): EngineMixerReadings {
  if (!connected || !age(elapsedMs) || elapsedMs >= maxAgeMs) return unavailable
  const sample = record(record(record(status)?.engine)?.deckMixer)
  if (!sample || sample.source !== 'nh10-planck' || !age(sample.ageMs) ||
      sample.ageMs + elapsedMs >= maxAgeMs) return unavailable
  return {
    ch1: position(sample.ch1),
    ch2: position(sample.ch2),
    crossfader: position(sample.crossfader),
    crossfaderEnabled: typeof sample.crossfaderEnabled === 'boolean' ? sample.crossfaderEnabled : null,
  }
}

export function deckPads(status: unknown, connected: boolean, elapsed: number) {
  const mix = record(record(record(status)?.engine)?.deckMixer)
  if (!connected || !age(elapsed) || mix?.source !== 'nh10-planck' || !age(mix.ageMs)
    || mix.ageMs + elapsed >= maxAgeMs || !Array.isArray(mix.pads) || mix.pads.length !== 2) return null
  const banks = mix.pads.map(value => {
    const bank = record(value)
    if (!bank || typeof bank.mode !== 'string' || !bank.mode || !Array.isArray(bank.cells) || bank.cells.length !== 4) return null
    const cells = bank.cells.map(value => {
      const cell = record(value)
      return {
        label: typeof cell?.label === 'string' ? cell.label : '',
        color: typeof cell?.color === 'string' && /^#[0-9a-f]{6}$/i.test(cell.color) ? cell.color : '',
        active: cell?.active === true,
      }
    })
    return { mode: bank.mode, second: bank.offset === 4, cells }
  })
  return banks.some(Boolean) ? banks : null
}

// Read the current report directly. Never retain Slip across a lost link.
export function deckLights(status: unknown, connected: boolean, elapsed: number) {
  const mix = record(record(record(status)?.engine)?.deckMixer)
  const lights = record(mix?.lights)
  if (!connected || !age(elapsed) || mix?.source !== 'nh10-planck' || !age(mix.ageMs)
    || mix.ageMs + elapsed >= maxAgeMs || !lights) return null
  const period = lights.periodMs
  const phase = lights.phaseMs
  const warning = lights.warningSeconds
  return {
    slip: [null, lights.slip1, lights.slip2].map(v => typeof v === 'boolean' ? v : null),
    seconds: age(warning) && warning <= 90 ? warning : null,
    flash: age(period) && period >= 400 && period <= 3000 && age(phase) && phase < period
      ? { period, phase: (phase + mix.ageMs + elapsed) % period } : null,
  }
}

export function nearTrackEnd(positionMs: number | null, seconds: number | undefined, warning: number) {
  if (positionMs === null || positionMs < 0 || !seconds || !Number.isFinite(seconds)) return false
  const remaining = seconds * 1000 - positionMs
  return remaining > 0 && remaining <= warning * 1000
}
