import { ref, shallowRef } from 'vue'
import { getNy27OrdersControl, ny27OrderGroup, type Ny27Order } from './ny27OrdersApi'
import { followOrders } from './orderTracks'

// Works while Studio is open, whatever tab is shown: hears a new request from
// the site at once over the live feed, counts the unseen ones for the rail and
// lets the search (and, with its switch, the upload) start by itself.
export const unseenOrders = ref(0)
let looking = false
export function lookingAtOrders(on: boolean) {
  looking = on
  if (on) unseenOrders.value = 0
}

export function watchOrders(tell: (orders: Ny27Order[]) => void) {
  const api = getNy27OrdersControl()
  if (!api) return () => {}
  const queued = shallowRef<readonly Ny27Order[]>([]), fresh = ref(false)
  let seen: Set<string> | null = null, busy = false, again = false
  async function read() {
    if (busy) { again = true; return }
    busy = true
    try {
      const result = await api!.list().catch(() => null)
      if (!result?.ok) { fresh.value = false; return }
      const rows = ny27OrderGroup(result.value.requests, 'queued')
      // The first reading only learns what is there already.
      const arrived = seen ? rows.filter(row => !seen!.has(row.id)) : []
      seen ??= new Set()
      for (const row of result.value.requests) seen.add(row.id)
      queued.value = rows
      fresh.value = true
      if (!arrived.length) return
      if (!looking) unseenOrders.value += arrived.length
      tell(arrived)
    } finally {
      busy = false
      if (again) { again = false; void read() }
    }
  }
  const wake = () => void read()
  const stopLive = api.onChanged?.(wake)
  const stopFollow = followOrders(api, queued, fresh)
  const timer = window.setInterval(wake, 60_000)
  window.addEventListener('online', wake)
  void read()
  return () => {
    window.clearInterval(timer)
    window.removeEventListener('online', wake)
    stopLive?.()
    stopFollow()
  }
}
