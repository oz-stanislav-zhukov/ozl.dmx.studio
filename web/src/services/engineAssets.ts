import { onScopeDispose, shallowRef, watch, type ComputedRef } from 'vue'
import { MAX_ART_BYTES, MAX_WAVE_BYTES, mediaAssetPath, normalizeWaveform, validArtwork, type AssetKind, type EngineMedia } from './engineMedia'
import type { Envelope } from './engineWave'

export interface EngineAsset {
  ref: EngineMedia
  artwork?: string
  artworkPending?: boolean
  wave?: Envelope
}

async function pull(path: string, signal: AbortSignal, max: number) {
  const res = await fetch(path, { method: 'GET', credentials: 'same-origin', mode: 'same-origin',
    redirect: 'error', cache: 'no-store', signal: AbortSignal.any([signal, AbortSignal.timeout(4500)]) })
  const mime = res.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? ''
  if (!res.ok || !res.body || Number(res.headers.get('content-length')) > max) throw new Error('Media unavailable')
  const reader = res.body.getReader()
  const parts: Uint8Array[] = []
  let length = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > max) { await reader.cancel(); throw new Error('Media too large') }
      parts.push(value)
    }
  } finally { reader.releaseLock() }
  const bytes = new Uint8Array(length)
  let offset = 0
  for (const part of parts) { bytes.set(part, offset); offset += part.byteLength }
  return { bytes, mime }
}

export function useEngineAssets(media: ComputedRef<Record<number, EngineMedia>>) {
  const assets = shallowRef<Record<number, EngineAsset>>({})
  type Job = { abort: AbortController; url?: string; timer?: ReturnType<typeof setTimeout> }
  type Active = { key: string; jobs: Partial<Record<AssetKind, Job>> }
  const work = new Map<number, Active>()
  const lastArtwork = new Map<number, string>()
  const publish = (id: number, asset: EngineAsset) => { assets.value = { ...assets.value, [id]: asset } }
  const identity = (m: EngineMedia) => JSON.stringify([m.epoch ?? '', m.sourceId, m.generation])

  function cancel(slot: Active, kind: AssetKind) {
    const job = slot.jobs[kind]
    if (!job) return
    delete slot.jobs[kind]
    job.abort.abort()
    clearTimeout(job.timer)
    if (job.url) URL.revokeObjectURL(job.url)
  }

  function clear(id: number, slot: Active) {
    cancel(slot, 'artwork')
    cancel(slot, 'waveform')
    const next = { ...assets.value }
    delete next[id]
    assets.value = next
    work.delete(id)
  }

  function start(ref: EngineMedia, slot: Active, kind: AssetKind) {
    const id = ref.deck
    const job: Job = { abort: new AbortController() }
    slot.jobs[kind] = job
    const current = () => work.get(id) === slot && slot.jobs[kind] === job && !job.abort.signal.aborted
    const finish = () => {
      clearTimeout(job.timer)
      if (kind === 'artwork' && current()) publish(id, { ...assets.value[id], ref, artworkPending: false })
    }
    if (kind === 'artwork') {
      // A background retry for a previously seen generation is not a
      // fresh load. Keep the static keyed fallback rather than shimmer.
      const first = lastArtwork.get(id) !== slot.key
      lastArtwork.set(id, slot.key)
      publish(id, { ...assets.value[id], ref, artworkPending: first })
      if (first) job.timer = setTimeout(finish, 2200)
    }

    async function load(attempt = 0) {
      const path = mediaAssetPath(ref, kind)
      if (!path || !current()) return
      let retry = false
      try {
        const payload = await pull(path, job.abort.signal, kind === 'artwork' ? MAX_ART_BYTES : MAX_WAVE_BYTES)
        if (!current()) return
        if (kind === 'artwork') {
          if (!validArtwork(payload.bytes, payload.mime)) return
          const blob = new Blob([payload.bytes], { type: payload.mime })
          const decoded = await createImageBitmap(blob)
          decoded.close()
          if (!current()) return
          job.url = URL.createObjectURL(blob)
          publish(id, { ...assets.value[id], ref, artwork: job.url })
        } else {
          if (payload.mime !== 'application/json') return
          const wave = normalizeWaveform(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(payload.bytes)), ref)
          if (wave) publish(id, { ...assets.value[id], ref, wave })
        }
      } catch {
        if (current() && attempt < 1) {
          retry = true
          await new Promise(resolve => setTimeout(resolve, 750))
          if (current()) void load(attempt + 1)
        }
      } finally {
        if (!retry) finish()
      }
    }
    void load()
  }

  function reconcile() {
    for (const [id, slot] of work) {
      const target = media.value[id]
      if (!target || slot.key !== identity(target)) clear(id, slot)
    }
    for (const ref of Object.values(media.value)) {
      let slot = work.get(ref.deck)
      if (!slot && (ref.artwork || ref.waveform)) {
        slot = { key: identity(ref), jobs: {} }
        work.set(ref.deck, slot)
        publish(ref.deck, { ref })
      }
      if (!slot) continue
      for (const kind of ['artwork', 'waveform'] as const) {
        if (ref[kind]) {
          if (!slot.jobs[kind]) start(ref, slot, kind)
        } else if (slot.jobs[kind]) {
          cancel(slot, kind)
          publish(ref.deck, kind === 'artwork'
            ? { ...assets.value[ref.deck], ref, artwork: undefined, artworkPending: false }
            : { ...assets.value[ref.deck], ref, wave: undefined })
        }
      }
    }
  }

  watch(() => JSON.stringify(Object.values(media.value).map(m => [m.deck, identity(m), m.artwork, m.waveform])), reconcile, { immediate: true })
  onScopeDispose(() => { for (const [id, slot] of work) clear(id, slot) })
  return function assetOf(ref: EngineMedia | undefined): EngineAsset | undefined {
    if (!ref) return
    const a = assets.value[ref.deck]
    if (a && identity(ref) === identity(a.ref)) return {
      ref,
      artwork: ref.artwork ? a.artwork : undefined,
      artworkPending: ref.artwork ? a.artworkPending : false,
      wave: ref.waveform ? a.wave : undefined,
    }
  }
}
