import type { HelperStatus, ShowConfig } from './types'

export function appliedStudioAuto(status: HelperStatus | null): boolean | null {
  const value = status?.config.studioAuto
  return status?.capabilities?.studioAuto === 1 && typeof value === 'boolean' ? value : null
}

// With partial configure, the absence of this key is intentional: a different
// editor may change ownership after our last GET. An old export without the key
// likewise must not switch the applied mode just because it has other changes.
export function studioAutoConfigure(status: HelperStatus, draft: ShowConfig, baseline: ShowConfig): boolean | undefined {
  const requested = draft.studioAuto
  if (requested === undefined || requested === baseline.studioAuto) return undefined
  if (typeof requested !== 'boolean') throw new Error('studioAuto must be boolean')
  if (status.capabilities?.studioAuto !== 1) {
    if (requested === false && baseline.studioAuto === undefined) return undefined
    throw new Error('Update the controller helper before applying Studio Auto')
  }
  const applied = appliedStudioAuto(status)
  if (applied === null) throw new Error('Wait for the controller to confirm light control before applying Studio Auto')
  if (requested === applied) return undefined
  if (status.running !== false) throw new Error('Stop DMX output before changing light control')
  return requested
}

export function studioAutoOwnership(status: HelperStatus | null, draft: ShowConfig, connected: boolean, busy: boolean, loading: boolean) {
  const supported = status?.capabilities?.studioAuto === 1
  const applied = appliedStudioAuto(status)
  const requested = supported && typeof draft.studioAuto === 'boolean' ? draft.studioAuto : applied === true
  const pending = applied !== null && requested !== applied
  const stopped = status?.running === false
  const locked = supported && applied !== false
  const state = !connected
    ? loading && !status ? 'loading' : 'offline'
    : !supported ? 'legacy'
    : applied === null ? 'unknown'
    : applied ? 'auto' : 'manual'

  return { applied, requested, pending, stopped, locked, state, disabled: !connected || applied === null || !stopped || busy } as const
}

const storedControls = [
  'intensity', 'red', 'green', 'blue', 'white',
  'pan', 'tilt', 'width', 'height', 'effect',
  'bpm', 'speed', 'phraseBeats', 'followDeck', 'midiClock',
  'showProgram', 'musicMode', 'showStyle', 'showPhraseBeats', 'showAccent',
  'showLasers', 'showLEDStrobe', 'showYellowStrobe', 'showYellowSpeed', 'showStrobe', 'showStrobeSpeed',
  'smokeArmed', 'smokeLevel', 'smokeInterval', 'smokeDuration',
] as const

export function studioAutoPartialConfigure(
  status: HelperStatus, command: Record<string, unknown>, draft: ShowConfig, baseline: ShowConfig,
): Record<string, unknown> {
  if (status.capabilities?.studioAuto !== 1 || command.action !== 'configure' ||
      !command.config || typeof command.config !== 'object' || Array.isArray(command.config)) return command
  const config = { ...command.config } as Record<string, unknown>
  // In particular, never replay an unedited brightness ceiling or optical
  // permission if another operator lowered/cleared it after our snapshot.
  for (const key of storedControls) if (draft[key] === baseline[key]) delete config[key]
  return { ...command, config }
}

export function studioAutoMasterCap(status: HelperStatus | null, connected: boolean): number | null {
  const diagnostic = connected && appliedStudioAuto(status) === true ? status?.studioAutoV1 : null
  const value = diagnostic?.masterCap
  return diagnostic?.enabled === true && typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 255
    ? value
    : null
}

const clockOrigins = ['local', 'peer', 'prolink', 'panel'] as const

export function studioAutoTempo(status: HelperStatus | null, connected: boolean) {
  const clock = connected && appliedStudioAuto(status) === true ? status?.clock : undefined
  if (!clock || !Number.isFinite(clock.bpm) || clock.bpm <= 0 || clock.bpm > 999) return null
  if (clock.source === 'manual') return { kind: 'reference', bpm: clock.bpm } as const
  if (clock.source !== 'deck') return null
  const deck = typeof clock.deck === 'number' && Number.isInteger(clock.deck) && clock.deck >= 1 && clock.deck <= 4 ? clock.deck : null
  const origin = clockOrigins.find(candidate => candidate === clock.sourceOrigin) ?? null
  return { kind: 'deck', deck, origin, bpm: clock.bpm, paused: clock.playing === false } as const
}
