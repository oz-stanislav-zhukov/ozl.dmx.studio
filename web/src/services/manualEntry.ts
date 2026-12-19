import type { InjectionKey } from 'vue'
import { fixturePlace } from './binds/model'
import { isManualAudioField, type ManualAudioField } from './manualChannelAudio'
import type { ManualFixtureState, ManualTarget } from './manualControl'
import type { HelperStatus } from './types'

// How the faders stand when a fixture enters Manual: channels the owner left
// to the show follow it again, sound sources keep playing, positions stay where
// they are so nothing is thrown into a corner, and everything else is at zero.
const STORE = 'ozldmx.manualAuto'
const positions = new Set(['pan', 'panFine', 'tilt', 'tiltFine', 'panelPan', 'panelTilt'])

type Source = { status: HelperStatus | null }
type Fixture = Pick<ManualFixtureState, 'target' | 'channelCaps' | 'channelsAuto' | 'audio' | 'takeoverChannels'>

const sourcesOf = (show: Source, profile: string) => {
  const profiles = show.status?.config.customProfiles
  return profiles && Object.hasOwn(profiles, profile) ? profiles[profile]?.channels.map(c => c.source) ?? [] : []
}
export function channelField(show: Source, target: ManualTarget, channel: number): ManualAudioField | null {
  const source = sourcesOf(show, target.profile)[channel - 1]
  return isManualAudioField(source) ? source : null
}
// Ordinary light the show can drive: what a held look plays on.
export const lightChannels = (show: Source, fixture: Pick<ManualFixtureState, 'target' | 'channelsAuto'>) =>
  (fixture.channelsAuto ?? []).filter(channel => channelField(show, fixture.target, channel) !== null)

function load(): Map<string, number[]> {
  const out = new Map<string, number[]>()
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(STORE) ?? '{}')
    if (!raw || typeof raw !== 'object') return out
    for (const [place, channels] of Object.entries(raw).slice(0, 256)) {
      if (Array.isArray(channels)) out.set(place, channels.filter(n => Number.isInteger(n) && n >= 1 && n <= 512))
    }
  } catch { /* starts empty */ }
  return out
}

export function createManualEntry(show: Source, lookOf: (fixture: ManualFixtureState) => string) {
  const saved = load()
  const whole = new Map<string, number>()

  function remember(target: ManualTarget, channels: readonly number[]) {
    saved.set(fixturePlace(target), [...new Set(channels)].sort((a, b) => a - b))
    try { localStorage.setItem(STORE, JSON.stringify(Object.fromEntries(saved))) } catch { /* lasts until restart */ }
  }
  // A scenario that needs one channel leaves the rest of the fixture with the show.
  async function keepShow(target: ManualTarget, work: () => Promise<void>) {
    const place = fixturePlace(target)
    whole.set(place, (whole.get(place) ?? 0) + 1)
    try { await work() } finally {
      const left = (whole.get(place) ?? 1) - 1
      if (left) whole.set(place, left)
      else whole.delete(place)
    }
  }
  function channels(fixture: ManualFixtureState): Record<string, 0 | 'auto'> | undefined {
    if (!fixture.takeoverChannels) return undefined
    const auto = entryChannels(fixture, sourcesOf(show, fixture.target.profile), {
      whole: whole.has(fixturePlace(fixture.target)), saved: saved.get(fixturePlace(fixture.target)) ?? [], lit: lookOf(fixture) !== '',
    })
    return Object.keys(auto).length ? auto : undefined
  }
  return { remember, keepShow, channels }
}

export function entryChannels(fixture: Fixture, sources: readonly (string | undefined)[],
  keep: { whole: boolean; saved: readonly number[]; lit: boolean }): Record<string, 0 | 'auto'> {
  const out: Record<string, 0 | 'auto'> = {}
  for (let channel = 1; channel <= (fixture.channelCaps?.length ?? 0); channel++) {
    const source = sources[channel - 1]
    const field = isManualAudioField(source) ? source : null
    if (fixture.channelsAuto?.includes(channel) && (keep.whole || keep.saved.includes(channel) || keep.lit && field)) out[channel] = 'auto'
    else if (!keep.whole && !(source && positions.has(source)) && !(field && fixture.audio?.[field])) out[channel] = 0
  }
  return out
}
export type ManualEntry = ReturnType<typeof createManualEntry>
export const manualEntryKey: InjectionKey<ManualEntry> = Symbol('studio.manualEntry')
