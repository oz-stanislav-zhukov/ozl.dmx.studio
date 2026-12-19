import { computed, reactive, ref } from 'vue'
import { action } from './api'
import type { useShowStore } from '../stores/show'

// Looks of the automatic show. The helper owns keys, defaults and limits;
// Studio only draws them and sends the values the owner moves, live.
export interface TuningSpec { key: string; def: number; min: number; max: number; step: number; unit: string }

const SEND_GAP_MS = 180
const HOLD_MS = 4000

export function tuningSpecs(raw: unknown): TuningSpec[] {
  if (!Array.isArray(raw)) return []
  const number = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
  return raw.filter((s): s is TuningSpec => !!s && typeof s === 'object' && typeof s.key === 'string' &&
    number(s.def) && number(s.min) && number(s.max) && number(s.step) && s.step > 0 && s.min < s.max && typeof s.unit === 'string')
}

export function useShowTuning(show: ReturnType<typeof useShowStore>) {
  const specs = computed(() => show.status?.capabilities?.showTuning === 1 ? tuningSpecs(show.status.showTuningV1) : [])
  const stored = computed(() => {
    const raw = show.status?.config.showTuning
    return (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  })
  // What the owner just moved, until the controller confirms it.
  const local = reactive<Record<string, { value: number; at: number }>>({})
  const error = ref('')
  let queue: Record<string, number | null> = {}
  let sending = false
  let timer: ReturnType<typeof setTimeout> | undefined

  function confirmed(spec: TuningSpec): number {
    const v = stored.value[spec.key]
    return typeof v === 'number' && Number.isFinite(v) ? v : spec.def
  }
  function value(spec: TuningSpec): number {
    const own = local[spec.key]
    return own && own.value !== confirmed(spec) && performance.now() - own.at < HOLD_MS ? own.value : confirmed(spec)
  }
  const changed = (spec: TuningSpec) => Math.abs(value(spec) - spec.def) > spec.step / 1000

  function set(spec: TuningSpec, next: number) {
    if (!show.connected || !Number.isFinite(next)) return
    const v = Number(Math.max(spec.min, Math.min(spec.max, next)).toFixed(4))
    local[spec.key] = { value: v, at: performance.now() }
    queue[spec.key] = Math.abs(v - spec.def) > spec.step / 1000 ? v : null
    if (!sending && timer === undefined) timer = setTimeout(flush, SEND_GAP_MS)
  }
  function reset(list: TuningSpec[]) { for (const spec of list) if (changed(spec)) set(spec, spec.def) }

  async function flush() {
    timer = undefined
    const values = queue
    queue = {}
    if (!Object.keys(values).length) return
    sending = true
    try {
      await action({ action: 'tune', values })
      error.value = ''
      show.refreshAfterFixtureAction()
    } catch (e) {
      error.value = e instanceof Error ? e.message : String(e)
      for (const key of Object.keys(values)) if (!(key in queue)) delete local[key]
    }
    sending = false
    if (Object.keys(queue).length) timer = setTimeout(flush, SEND_GAP_MS)
  }
  return { specs, value, changed, set, reset, error }
}
