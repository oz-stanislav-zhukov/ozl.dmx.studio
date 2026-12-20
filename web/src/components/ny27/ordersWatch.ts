import { ref, shallowRef } from 'vue'
import { getNy27OrdersControl, ny27OrderGroup, type Ny27Order } from './ny27OrdersApi'
import { followOrders } from './orderTracks'

// Works while Studio is open, whatever tab is shown: hears a new request from
// the site at once over the live feed, counts the unseen ones for the rail and
// lets the search (and, with its switch, the upload) start by itself.
export const unseenOrders = ref(0)
// New requests the orders tab has not shown yet: it brings them into view.
export const arrivedOrders = ref<ReadonlySet<string>>(new Set())
let looking = false
let take: ((requests: readonly Ny27Order[]) => void) | undefined
let kick: (() => void) | undefined
// The desktop bridge answers one list request at a time: while the orders tab
// is open it reads the list itself and hands it over here, so the two never
// ask at once.
export function lookingAtOrders(on: boolean) {
  looking = on
  if (on) unseenOrders.value = 0
  else kick?.()
}
export function shareOrders(requests: readonly Ny27Order[]) { take?.(requests) }

export function watchOrders(tell: (orders: Ny27Order[]) => void) {
  const api = getNy27OrdersControl()
  if (!api) return () => {}
  const queued = shallowRef<readonly Ny27Order[]>([]), fresh = ref(false)
  let seen: Set<string> | null = null, busy = false, again = false
  function learn(requests: readonly Ny27Order[]) {
    const rows = ny27OrderGroup(requests, 'queued')
    // The first reading only learns what is there already.
    const arrived = seen ? rows.filter(row => !seen!.has(row.id)) : []
    seen ??= new Set()
    for (const row of requests) seen.add(row.id)
    queued.value = rows
    fresh.value = true
    if (!arrived.length) return
    arrivedOrders.value = new Set([...arrivedOrders.value, ...arrived.map(row => row.id)])
    if (!looking) unseenOrders.value += arrived.length
    tell(arrived)
  }
  async function read() {
    if (looking) return // the open tab reads and shares the list
    if (busy) { again = true; return }
    busy = true
    try {
      const result = await api!.list().catch(() => null)
      if (result?.ok) learn(result.value.requests)
      else if (result?.code !== 'busy') fresh.value = false
    } finally {
      busy = false
      if (again) { again = false; void read() }
    }
  }
  const wake = () => void read()
  take = learn
  kick = wake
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
    take = kick = undefined
  }
}
