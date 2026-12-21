import { onScopeDispose, shallowRef, watch, type ComputedRef } from 'vue'
import { MAX_ART_BYTES, MAX_WAVE_BYTES, mediaAssetPath, normalizeWaveform, validArtwork, type AssetKind, type EngineMedia } from './engineMedia'
import type { Envelope } from './engineWave'
import { laneWaveMode, type LaneWaveMode } from '../stores/laneWave'

export interface EngineAsset {
  ref: EngineMedia
  artwork?: string
  artworkPending?: boolean
  wave?: Envelope
  // Detailed wave decoded on the PC from the deck's own track file (0.6.30).
  detail?: Envelope
  // Where the PC is with that detailed wave, for the lane label (0.6.33).
  detailProgress?: DetailProgress
}

export interface DetailProgress { phase: 'queued' | 'download' | 'analyze' | 'failed' | 'canceled'; percent: number }

// The owner can stop the PC download/analysis of a deck's track (2026-12-21);
// that track then keeps the console's wave until another one is loaded.
const cancelPaths = new Map<number, string>()
export async function cancelDetail(deck: number) {
  const path = cancelPaths.get(deck)
  if (!path) return
  await fetch(path, { method: 'POST', credentials: 'same-origin', mode: 'same-origin', redirect: 'error', cache: 'no-store' }).catch(() => undefined)
}

async function pullProgress(path: string, signal: AbortSignal): Promise<DetailProgress | 'ready' | undefined> {
  const res = await fetch(path, { method: 'GET', credentials: 'same-origin', mode: 'same-origin',
    redirect: 'error', cache: 'no-store', signal: AbortSignal.any([signal, AbortSignal.timeout(2500)]) })
  if (!res.ok) return
  const raw: unknown = await res.json()
  if (!raw || typeof raw !== 'object') return
  const { phase, percent } = raw as { phase?: unknown; percent?: unknown }
  if (phase === 'ready') return 'ready'
  if ((phase === 'queued' || phase === 'download' || phase === 'analyze' || phase === 'failed' || phase === 'canceled') &&
      typeof percent === 'number' && Number.isFinite(percent)) return { phase, percent: Math.max(0, Math.min(100, Math.round(percent))) }
}

async function pull(path: string, signal: AbortSignal, max: number, timeoutMs = 4500) {
  const res = await fetch(path, { method: 'GET', credentials: 'same-origin', mode: 'same-origin',
    redirect: 'error', cache: 'no-store', signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) })
  const mime = res.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? ''
  if (!res.ok || !res.body || Number(res.headers.get('content-length')) > max) throw Object.assign(new Error('Media unavailable'), { status: res.status })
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
  return { bytes, mime, status: res.status }
}

export function useEngineAssets(media: ComputedRef<Record<number, EngineMedia>>, { detail = true } = {}) {
  const assets = shallowRef<Record<number, EngineAsset>>({})
  type Job = { abort: AbortController; url?: string; timer?: ReturnType<typeof setTimeout> }
  type Active = { key: string; detailMode?: LaneWaveMode; jobs: Partial<Record<AssetKind, Job>> }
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
    cancel(slot, 'detail')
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

    // The PC downloads the mp3 and builds the wave; also when the console
    // cannot (a very long mix, for one), so the lane still shows its progress.
    function pcDetail() {
      // The bridge builds the wave in the background (download capped so the
      // link keeps room for deck status); here only short polls, then one
      // fetch of the finished wave. No request is held open meanwhile.
      const base = mediaAssetPath(ref, 'detail')
      if (base) cancelPaths.set(id, base.replace(/\/detail$/, '/cancel'))
      const poll = async () => {
        if (!current() || !base) return
        let wait = 700
        try {
          const p = await pullProgress(base.replace(/\/detail$/, '/progress'), job.abort.signal)
          if (!current()) return
          if (p === 'ready') {
            const payload = await pull(base, job.abort.signal, MAX_WAVE_BYTES, 20000)
            const wave = current() && payload.mime === 'application/json'
              ? normalizeWaveform(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(payload.bytes)), ref) : null
            if (wave) { publish(id, { ...assets.value[id], ref, detail: wave, detailProgress: undefined }); return }
          } else {
            publish(id, { ...assets.value[id], ref, detailProgress: p })
            if (p?.phase === 'canceled') return
            if (p?.phase === 'failed') wait = 5000
          }
        } catch { wait = 2000 /* keep the last label */ }
        if (current()) job.timer = setTimeout(poll, wait)
      }
      job.timer = setTimeout(poll, 200)
    }
    if (kind === 'detail' && laneWaveMode.value === 'numark') {
      // The console analyses the track itself; only the finished wave comes here.
      const path = mediaAssetPath(ref, 'console')
      const poll = async () => {
        if (!current() || !path) return
        let wait = 700
        try {
          const payload = await pull(path, job.abort.signal, MAX_WAVE_BYTES, 20000)
          if (!current()) return
          const raw: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(payload.bytes))
          if (payload.status === 202) {
            const percent = Number((raw as { percent?: unknown } | null)?.percent)
            publish(id, { ...assets.value[id], ref, detailProgress: { phase: 'analyze', percent: Math.max(0, Math.min(100, percent || 0)) } })
          } else {
            const wave = normalizeWaveform(raw, ref)
            if (wave) publish(id, { ...assets.value[id], ref, detail: wave, detailProgress: undefined })
            else pcDetail()
            return
          }
        } catch (error) {
          wait = 3000
          const status = (error as { status?: number }).status
          if (current() && (status === 404 || status === 422)) { pcDetail(); return }
        }
        if (current()) job.timer = setTimeout(poll, wait)
      }
      job.timer = setTimeout(poll, 200)
      return
    }
    if (kind === 'detail') {
      pcDetail()
      return
    }

    async function load(attempt = 0) {
      const path = mediaAssetPath(ref, kind)
      if (!path || !current()) return
      let retry = false
      try {
        // The PC downloads and decodes the whole track for the detail wave.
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
      // A slow or dropped link (mobile internet: up to ~5 s) only hides the
      // media row; keep the loaded wave until a different track appears.
      if (target && slot.key !== identity(target)) clear(id, slot)
    }
    for (const ref of Object.values(media.value)) {
      let slot = work.get(ref.deck)
      if (!slot && (ref.artwork || ref.waveform)) {
        slot = { key: identity(ref), jobs: {} }
        work.set(ref.deck, slot)
        publish(ref.deck, { ref })
      }
      if (!slot) continue
      if (slot.detailMode !== laneWaveMode.value) {
        // Another way to get the wave: forget the previous one.
        if (slot.jobs.detail) {
          cancel(slot, 'detail')
          publish(ref.deck, { ...assets.value[ref.deck], ref, detail: undefined, detailProgress: undefined })
        }
        slot.detailMode = laneWaveMode.value
      }
      for (const kind of ['artwork', 'waveform', 'detail'] as const) {
        if (kind === 'detail' ? detail && !ref.streamWave && ref.waveform && laneWaveMode.value !== 'simple' : ref[kind]) {
          if (!slot.jobs[kind]) start(ref, slot, kind)
        } else if (slot.jobs[kind]) {
          cancel(slot, kind)
          publish(ref.deck, kind === 'artwork'
            ? { ...assets.value[ref.deck], ref, artwork: undefined, artworkPending: false }
            : kind === 'detail' ? { ...assets.value[ref.deck], ref, detail: undefined, detailProgress: undefined }
            : { ...assets.value[ref.deck], ref, wave: undefined })
        }
      }
    }
  }

  watch(() => JSON.stringify([laneWaveMode.value, Object.values(media.value).map(m => [m.deck, identity(m), m.artwork, m.waveform])]), reconcile, { immediate: true })
  onScopeDispose(() => { for (const [id, slot] of work) clear(id, slot) })
  function assetOf(ref: EngineMedia | undefined): EngineAsset | undefined {
    if (!ref) return
    const a = assets.value[ref.deck]
    if (a && identity(ref) === identity(a.ref)) return {
      ref,
      artwork: ref.artwork ? a.artwork : undefined,
      artworkPending: ref.artwork ? a.artworkPending : false,
      wave: ref.waveform ? a.wave : undefined,
      detail: ref.waveform && laneWaveMode.value !== 'simple' ? a.detail : undefined,
      detailProgress: ref.waveform && laneWaveMode.value !== 'simple' ? a.detailProgress : undefined,
    }
  }
  // Last loaded asset of a deck while its media row is temporarily missing.
  function held(deck: number): EngineAsset | undefined {
    return assets.value[deck]
  }
  return Object.assign(assetOf, { held })
}
