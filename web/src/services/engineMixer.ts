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
