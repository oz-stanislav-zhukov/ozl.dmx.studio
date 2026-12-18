import { reactive, ref, shallowRef } from 'vue'
import type { LocalLibrary, LocalTrack, TrackMatch, TrackQuery } from './ny27LocalLibrary'
import { parseNy27TrackPrefill } from './ny27TrackPrefill'

// Survives switching Studio tabs only. No persistence, network calls or native paths.
export const ny27RequestDraft = {
  library: shallowRef<LocalLibrary | null>(null),
  query: reactive<TrackQuery>({ title: '', artist: '', version: '' }),
  queue: shallowRef<LocalTrack[]>([]),
  results: shallowRef<TrackMatch[]>([]),
  searched: ref(false),
  prefilled: ref(false),
}

export function applyNy27TrackPrefill(raw: unknown) {
  const track = parseNy27TrackPrefill(raw)
  if (!track) return false
  Object.assign(ny27RequestDraft.query, track, { version: '' })
  ny27RequestDraft.searched.value = false
  ny27RequestDraft.results.value = []
  ny27RequestDraft.prefilled.value = true
  return true
}

export function subscribeNy27TrackPrefill(onPrefill: () => void) {
  const local = window as Window & {
    ozlNy27Requests?: { onPrefill(callback: (raw: unknown) => void): () => void }
  }
  return local.ozlNy27Requests?.onPrefill(raw => {
    if (applyNy27TrackPrefill(raw)) onPrefill()
  })
}
