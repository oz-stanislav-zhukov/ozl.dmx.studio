import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch, type Ref } from 'vue'
import {
  canSetNy27Status, mustClearNy27Rows,
  type Ny27Order, type Ny27OrderCode, type Ny27OrdersControl, type Ny27OrderStatus,
} from './ny27OrdersApi'

const REFRESH_MS = 15_000
// With the live feed the timer is only a safety net.
const LIVE_REFRESH_MS = 90_000
const BACKOFF_MS = 30_000

type Mutation = { id: string; status: Ny27OrderStatus | 'deleted' }
type ActionReport = { type: 'done'; order: Ny27Order } | { type: 'deleted'; order: Ny27Order } |
  { type: 'failed'; code: Ny27OrderCode }

export function useNy27Orders(api: Ny27OrdersControl | null, paused: Readonly<Ref<boolean>>) {
  const rows = shallowRef<readonly Ny27Order[]>([])
  const lastSync = ref<number>()
  const issue = ref<Ny27OrderCode>()
  const reading = ref(false)
  const pending = shallowRef<Mutation>()
  const action = shallowRef<ActionReport>()
  const fresh = computed(() => lastSync.value !== undefined && !issue.value && !paused.value)

  let timer: number | undefined
  let mounted = false
  let active = false
  let epoch = 0
  let wakeAfterOperation = false
  let stopLive: (() => void) | undefined
  let quickTries = 0

  function stopTimer() {
    window.clearTimeout(timer)
    timer = undefined
  }

  function canRead() {
    return mounted && !paused.value && document.visibilityState === 'visible'
  }

  function current(started: number) {
    return mounted && epoch === started
  }

  function purge() {
    rows.value = []
    lastSync.value = undefined
    action.value = undefined
  }

  function recordProblem(code: Ny27OrderCode) {
    if (mustClearNy27Rows(code)) purge()
    issue.value = code
  }

  function schedule() {
    stopTimer()
    if (!api || !canRead() || lastSync.value === undefined || issue.value === 'rate-limited') return
    timer = window.setTimeout(() => { void refresh() },
      issue.value ? BACKOFF_MS : stopLive ? LIVE_REFRESH_MS : REFRESH_MS)
  }

  function finish() {
    active = false
    if (wakeAfterOperation) {
      wakeAfterOperation = false
      if (canRead()) {
        void refresh()
        return
      }
    }
    schedule()
  }

  async function refresh() {
    if (!api || !canRead() || active) return
    active = true
    const started = epoch
    stopTimer()
    reading.value = true
    try {
      // The desktop bridge verifies the current key session before listing rows.
      const result = await api.list()
      if (!current(started)) return
      if (!result.ok) {
        // The background reader of the orders may hold the bridge for a moment.
        if (result.code === 'busy' && quickTries < 4) {
          quickTries++
          window.setTimeout(() => { void refresh() }, 700)
          return
        }
        recordProblem(result.code)
        return
      }
      quickTries = 0
      rows.value = result.value.requests
      lastSync.value = Date.now()
      issue.value = undefined
    } catch {
      if (current(started)) recordProblem('unavailable')
    } finally {
      reading.value = false
      finish()
    }
  }

  async function setStatus(row: Ny27Order, status: Ny27OrderStatus): Promise<Ny27Order | null> {
    if (!api || !canRead() || active || !fresh.value) return null
    const target = rows.value.find(item => item.id === row.id)
    if (!target || target.revision !== row.revision || !canSetNy27Status(target.status, status)) return null
    const started = epoch
    const input = { id: target.id, revision: target.revision, status }
    active = true
    stopTimer()
    action.value = undefined
    pending.value = { id: input.id, status }
    let reread = false

    function fail(code: Ny27OrderCode) {
      recordProblem(code)
      action.value = { type: 'failed', code }
      reread = ['stale', 'not-found', 'transition', 'unknown-outcome', 'protocol-error'].includes(code)
    }

    try {
      const result = await api.setStatus(input)
      if (!current(started)) return null
      if (!result.ok) { fail(result.code); return null }

      // Apply only an authoritative acknowledgment of this exact compare-and-set.
      const next = result.value.request
      if (next.id !== input.id || next.status !== status || next.revision !== input.revision + 1) {
        fail('unknown-outcome')
        return null
      }
      rows.value = rows.value.map(order => order.id === next.id ? next : order)
      action.value = { type: 'done', order: next }
      return next
    } catch {
      if (current(started)) fail('unknown-outcome')
      return null
    } finally {
      pending.value = undefined
      wakeAfterOperation ||= reread && current(started)
      finish()
    }
  }

  async function remove(row: Ny27Order): Promise<boolean> {
    if (!api?.archive || !canRead() || active || !fresh.value) return false
    const target = rows.value.find(item => item.id === row.id)
    if (!target || target.revision !== row.revision) return false
    const started = epoch
    active = true
    stopTimer()
    action.value = undefined
    pending.value = { id: target.id, status: 'deleted' }
    let reread = false
    try {
      const result = await api.archive({ id: target.id, revision: target.revision })
      if (!current(started)) return false
      if (!result.ok) {
        recordProblem(result.code)
        action.value = { type: 'failed', code: result.code }
        reread = ['stale', 'not-found', 'unknown-outcome', 'protocol-error'].includes(result.code)
        return false
      }
      rows.value = rows.value.filter(order => order.id !== target.id)
      action.value = { type: 'deleted', order: target }
      return true
    } catch {
      if (current(started)) {
        recordProblem('unknown-outcome')
        action.value = { type: 'failed', code: 'unknown-outcome' }
        reread = true
      }
      return false
    } finally {
      pending.value = undefined
      wakeAfterOperation ||= reread && current(started)
      finish()
    }
  }

  function wake() {
    if (!canRead()) {
      stopTimer()
      return
    }
    if (active) wakeAfterOperation = true
    else void refresh()
  }

  watch(paused, (value) => {
    epoch++
    stopTimer()
    purge()
    issue.value = undefined
    if (!value) wake()
  }, { flush: 'sync' })

  onMounted(() => {
    mounted = true
    document.addEventListener('visibilitychange', wake)
    window.addEventListener('online', wake)
    stopLive = api?.onChanged?.(() => wake())
    wake()
  })

  onBeforeUnmount(() => {
    mounted = false
    epoch++
    stopTimer()
    purge()
    document.removeEventListener('visibilitychange', wake)
    window.removeEventListener('online', wake)
    stopLive?.()
    stopLive = undefined
  })

  const canDelete = !!api?.archive
  return { rows, lastSync, issue, reading, pending, action, fresh, refresh, setStatus, remove, canDelete }
}
