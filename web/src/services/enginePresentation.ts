import { engineDecks, freshDeckSamples, type EngineDeck } from './engineTelemetry.ts'
import { engineMediaObservations, MEDIA_FRESH_MS, type EngineMedia, type EngineMediaObservation } from './engineMedia.ts'
import { engineMixer, type EngineMixerReadings } from './engineMixer.ts'
import type { HelperStatus } from './types'

const ttl = 1500
// A single late/missing status (tens of ms) must not flash the card or the
// "Snapshot" badge. The badge appears only once data is this old.
const staleGrace = 2500
// A busy link (track download, phone internet) delays status by seconds. The
// last reading stays on screen, frozen, for this long instead of blanking.
const clockHold = 6000
// Track identity is slow by nature: badge only when it stopped refreshing.
const mediaStaleGrace = 6000
const mediaFreshAt = (observedAt: number, now: number) => now >= observedAt && now - observedAt < MEDIA_FRESH_MS
const mediaStaleAt = (observedAt: number, now: number) => now - observedAt > mediaStaleGrace
const ids = [1, 2] as const
const epochPattern = /^[a-f0-9]{32}:[a-f0-9]{1,16}$/
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const positive = (value: unknown): boolean => finite(value) && value > 0
const object = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null

type ValueKey = 'title' | 'artist' | 'key' | 'deckColor' | 'durationMs' | 'artwork' | 'waveform'
type Value = string | number | boolean
type PreviousValue = { value: Value; observedAt: number }
type ClockSample = { view: EngineDeck; at: number | null; observedAt: number }
type Track = {
  id: string
  fields: Map<ValueKey, PreviousValue>
  media?: EngineMedia // last shown card of THIS generation only
  seenAt?: number
  clock?: ClockSample
  strictlyAfter?: number
}

export interface EnginePresentation {
  decks: EngineDeck[]
  media: Record<number, EngineMedia>
  stale: ReadonlySet<number>
  mixer: EngineMixerReadings
  mixerStale: boolean
}

const emptyMixer = engineMixer(null, false, 0)
const emptyDeck = (id: number): EngineDeck => ({
  id, live: false, source: '', sourceId: '', master: false, lead: false, cue: false,
  playing: null, bpm: null, positionMs: null, pitch: null, msPerBeat: null, phase: null, clockOnly: false,
})
const heldAt = (observedAt: number, now: number) => now >= observedAt && now - observedAt < clockHold
const freshAt = (observedAt: number, now: number) => now >= observedAt && now - observedAt < ttl
const staleAt = (observedAt: number, now: number) => now - observedAt > staleGrace

function mediaFor(track: Track, reading: EngineMediaObservation, epoch: string, age: number, now: number) {
  const { ref } = reading
  const observedAt = now - reading.ageMs - age
  let held = false
  function value<K extends ValueKey>(key: K, next: EngineMedia[K] | null): EngineMedia[K] | null {
    const last = track.fields.get(key)
    if (next !== null && (!last || observedAt >= last.observedAt - 10)) {
      track.fields.set(key, { value: next, observedAt: Math.max(observedAt, last?.observedAt ?? observedAt) })
      return next
    }
    if (last && mediaFreshAt(last.observedAt, now)) {
      if (mediaStaleAt(last.observedAt, now)) held = true
      return last.value as EngineMedia[K]
    }
    track.fields.delete(key)
    return null
  }

  const media: EngineMedia = {
    ...ref, epoch,
    title: value('title', ref.title), artist: value('artist', ref.artist),
    key: value('key', ref.key), deckColor: value('deckColor', ref.deckColor),
    durationMs: value('durationMs', ref.durationMs),
    artwork: value('artwork', reading.artwork) === true,
    waveform: value('waveform', reading.waveform) === true,
  }
  return { media, held }
}

function timingSample(deck: EngineDeck, sample: ReturnType<typeof freshDeckSamples>, now: number): ClockSample | undefined {
  const picked = sample.get(deck.id)
  if (!picked || !deck.live) return
  const clock = picked.sample
  if (!deck.sourceId || !(positive(clock.currentBpm) || positive(clock.bpm) || positive(clock.at) && deck.positionMs !== null)) return
  if (clock.source === 'local' && !positive(clock.currentBpm)) {
    // A zero/omitted current tempo is not a tempo or pitch reset event.
    deck = { ...deck, bpm: null, pitch: null, msPerBeat: null }
  }
  const at = finite(clock.at) && clock.at > 0 ? clock.at : null
  const age = picked.age
  return freshAt(now - age, now) ? { view: deck, at, observedAt: now - age } : undefined
}

/** Short display snapshots, never a playback, beat or lighting authority. */
export class EnginePresentationCache {
  private epoch: string | null = null
  private tracks = new Map<number, Track>()
  private retired = new Map<number, string[]>()
  private lastIdentity = new Map<number, { id: string; at: number | null }>()
  private lastShown: { view: EnginePresentation; at: number } | undefined
  private lastMixer: { readings: EngineMixerReadings; observedAt: number } | undefined

  private reset(epoch: string | null) {
    this.epoch = epoch
    this.tracks.clear()
    this.retired.clear()
    this.lastIdentity.clear()
    this.lastMixer = undefined
    this.lastShown = undefined
  }

  read(status: HelperStatus | null, connected: boolean, elapsed: number, rtt: number, now: number): EnginePresentation {
    // A short silence of the link: the same frozen card, marked as a snapshot
    // once it is old. Nothing is extrapolated and control stays locked.
    const last = this.lastShown
    if (!connected && last && status && finite(elapsed) && elapsed >= 0 && finite(now) && heldAt(last.at, now)) {
      return { ...last.view, stale: staleAt(last.at, now) ? new Set(ids) : last.view.stale, mixerStale: staleAt(last.at, now) }
    }
    const view = this.resolve(status, connected, elapsed, rtt, now)
    if (connected && status && finite(elapsed) && finite(now)) this.lastShown = { view, at: now - Math.max(0, elapsed) }
    return view
  }

  private resolve(status: HelperStatus | null, connected: boolean, elapsed: number, rtt: number, now: number): EnginePresentation {
    const age = elapsed + rtt
    const stale = new Set<number>()
    const media: Record<number, EngineMedia> = {}
    if (!status || !connected || !finite(elapsed) || !finite(rtt) || !finite(now) || elapsed < 0 || rtt < 0) {
      this.reset(null)
      return { decks: ids.map(emptyDeck), media, stale, mixer: emptyMixer, mixerStale: false }
    }

    const doc = object(status)
    const wire = object(doc?.deckPresentationV1)
    const epoch = typeof wire?.epoch === 'string' && epochPattern.test(wire.epoch) ? wire.epoch : null
    const legacyEpoch = typeof status.patchRevision === 'string' && /^[a-f0-9]{32}$/i.test(status.patchRevision)
      ? status.patchRevision : ''
    const active = epoch ?? 'legacy:' + legacyEpoch
    if (this.epoch !== active) this.reset(active)

    const decks = engineDecks(status, connected, age).filter(deck => deck.id === 1 || deck.id === 2)
    const samples = freshDeckSamples(status, connected, age)
    const observations = epoch
      ? engineMediaObservations(wire, age, (id, source) => (id === 1 || id === 2) && source === 'local:' + id)
      : doc?.deckPresentationV1 !== undefined ? {} : engineMediaObservations(status.deckMediaV1, age,
        (id, source) => !!source && decks.some(deck => deck.id === id && deck.live && !deck.clockOnly && deck.sourceId === source))
    const visible = ids.map(id => {
      const current = decks.find(deck => deck.id === id) ?? emptyDeck(id)
      const sampled = timingSample(current, samples, now)
      const observation = observations[id]
      const kept = this.tracks.get(id)
      if (!observation && kept?.media && kept.seenAt !== undefined && mediaFreshAt(kept.seenAt, now) &&
          (!sampled || sampled.view.sourceId === kept.media.sourceId)) {
        // Short gap in the media witness only: keep the same card. A new
        // generation still starts from an empty Track (no inheritance).
        media[id] = kept.media
        if (mediaStaleAt(kept.seenAt, now)) stale.add(id)
        if (sampled) return sampled.view
        if (kept.clock && heldAt(kept.clock.observedAt, now)) {
          if (staleAt(kept.clock.observedAt, now)) stale.add(id)
          return kept.clock.view
        }
        return current.clockOnly ? current : emptyDeck(id)
      }
      if (!observation || (sampled && sampled.view.sourceId !== observation.ref.sourceId)) {
        this.tracks.delete(id)
        return sampled?.view ?? (current.clockOnly ? current : emptyDeck(id))
      }
      const identity = JSON.stringify([observation.ref.sourceId, observation.ref.generation])
      const old = this.tracks.get(id)
      const gone = this.retired.get(id) ?? []
      if (epoch && gone.includes(identity)) return emptyDeck(id)
      const track: Track = old?.id === identity ? old : { id: identity, fields: new Map<ValueKey, PreviousValue>() }
      const previousIdentity = this.lastIdentity.get(id)
      if (previousIdentity && previousIdentity.id !== identity) {
        if (previousIdentity.at !== null) track.strictlyAfter = previousIdentity.at
        if (epoch) this.retired.set(id, [previousIdentity.id, ...gone].slice(0, 8))
      }
      this.tracks.set(id, track)
      this.lastIdentity.set(id, { id: identity, at: previousIdentity?.id === identity ? previousIdentity.at : null })

      const view = mediaFor(track, observation, active, age, now)
      media[id] = view.media
      track.media = view.media
      track.seenAt = now - observation.ageMs - age
      if (view.held) stale.add(id)
      const floor = track.strictlyAfter
      const lastAt = track.clock?.at ?? (previousIdentity?.id === identity ? previousIdentity.at : null)
      if (sampled && (floor === undefined || sampled.at !== null && sampled.at > floor) &&
          (lastAt == null || sampled.at !== null && sampled.at >= lastAt)) {
        const previous = track.clock
        // Partial legacy defaults only retain already-proven timing fields
        // within this exact generation. A fresh Pause and a valid zero win.
        const duration = view.media.durationMs
        const safe = duration !== null && sampled.view.positionMs !== null && sampled.view.positionMs > duration
          ? { ...sampled.view, positionMs: duration }
          : sampled.view
        if (previous && safe.bpm === null && freshAt(previous.observedAt, now)) {
          if (staleAt(previous.observedAt, now)) stale.add(id)
          return { ...safe, bpm: previous.view.bpm, pitch: previous.view.pitch, phase: previous.view.phase,
            msPerBeat: previous.view.msPerBeat }
        }
        track.clock = { ...sampled, view: safe }
        this.lastIdentity.set(id, { id: identity, at: sampled.at })
        return safe
      }
      if (track.clock && heldAt(track.clock.observedAt, now)) {
        if (staleAt(track.clock.observedAt, now)) stale.add(id)
        return track.clock.view // a snapshot: do not extrapolate through the gap
      }
      return emptyDeck(id)
    })

    const rawMixer = object(object(doc?.engine)?.deckMixer)
    let mixer = engineMixer(status, connected, age)
    let mixerStale = false
    if (mixer.ch1 !== null || mixer.ch2 !== null || mixer.crossfader !== null || mixer.crossfaderEnabled !== null) {
      const reported = rawMixer?.ageMs
      if (finite(reported)) this.lastMixer = { readings: mixer, observedAt: now - reported - age }
    } else if (epoch && (object(doc?.engine)?.deckMixer === undefined || rawMixer?.source === 'nh10-planck') &&
        this.lastMixer && heldAt(this.lastMixer.observedAt, now)) {
      // Mixer belongs to the endpoint, not a track. Show only the last
      // physical positions during a very short same-endpoint interruption.
      mixer = { ...this.lastMixer.readings, crossfaderEnabled: null }
      mixerStale = staleAt(this.lastMixer.observedAt, now)
    } else {
      this.lastMixer = undefined
    }

    return { decks: visible, media, stale, mixer, mixerStale }
  }
}
