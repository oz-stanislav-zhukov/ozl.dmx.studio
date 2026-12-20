import { reactive, ref, shallowRef, watch, type Ref } from 'vue'
import { music, players, preferred, type Hit, type Source } from './music'
import { cached, keep } from './musicCache'
import { jobs, key, send } from './musicJobs'
import { matchesOrder, orderQuery } from './orderMatch'
import type { Ny27Order, Ny27OrdersControl, OrderTrack, OrderTrackState } from './ny27OrdersApi'

// Finds the queued requests one at a time, the next one to play first. The
// player's own library is asked before any service, and every step is shared
// through the site, so another Studio sees it and leaves the track alone.
const ACTIVE = new Set<OrderTrackState>(['searching', 'downloading', 'uploading', 'analyzing', 'importing'])
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

function stored(name: string, initial: boolean) {
  const value = ref(localStorage.getItem(name) === null ? initial : localStorage.getItem(name) === 'on')
  watch(value, on => { try { localStorage.setItem(name, on ? 'on' : 'off') } catch { /* session only */ } })
  return value
}
export const autoFind = stored('ozldmx.ordersFind', true)
export const autoLoad = stored('ozldmx.ordersLoad', false)
export const tracks = reactive(new Map<string, OrderTrack>())
export const offline = ref(false) // the player's library cannot be read
export const searchOpen = ref(false) // the DJ's own search goes first

const queue = shallowRef<readonly Ny27Order[]>([])
const working = new Set<string>(), later = new Map<string, number>()
let api: Ny27OrdersControl | null = null, pumping = false

type Step = { state: OrderTrackState | 'none'; progress?: number; hit?: Pick<Hit, 'source' | 'artist' | 'title' | 'time'>; force?: boolean }
async function report(id: string, { state, progress = 0, hit, force = false }: Step) {
  const name = hit ? [hit.artist, hit.title].filter(Boolean).join(' · ').replace(/[\x00-\x1f\x7f-\x9f]/g, ' ').slice(0, 200) : ''
  const label = hit?.time ? name + ' · ' + hit.time : name
  const result = await api!.setTrack!({ id, state, progress, source: hit?.source ?? '', label, force }).catch(() => null)
  if (!result) return 'failed'
  if (!result.ok) return result.code
  if (result.value.track) tracks.set(id, result.value.track)
  else tracks.delete(id)
  return 'ok'
}

async function readTracks() {
  const result = await api?.tracks?.().catch(() => null)
  if (!result?.ok) return false
  const next = new Map(result.value.tracks.map(track => [track.id, track]))
  for (const id of [...tracks.keys()]) if (!next.has(id) && !working.has(id)) tracks.delete(id)
  for (const [id, track] of next) if (!working.has(id)) tracks.set(id, track)
  return true
}

// What is really on the player wins over anything reported before.
async function readLibrary() {
  const orders = queue.value.slice(0, 200)
  const reply = await music?.action('library', undefined, orders.map(orderQuery)).catch(() => null)
  if (!reply?.ok) return false
  for (const [index, order] of orders.entries()) {
    const rows = reply.results[index]!.filter(hit => matchesOrder(order, hit))
    const hit = rows.find(row => row.analyzed) ?? rows[0]
    if (!hit || working.has(order.id)) continue
    const state = hit.analyzed ? 'done' : 'raw', known = tracks.get(order.id)
    if (known?.state === state || known && ACTIVE.has(known.state) && !known.mine && !known.expired) continue
    await report(order.id, { state, progress: 1, hit, force: true })
  }
  return true
}

// undefined: the main service did not answer. null: it did, and the track is not there.
async function search(order: Ny27Order): Promise<Hit | null | undefined> {
  const query = orderQuery(order)
  // Apple only finds tracks, it has no file to load: the DJ opens it himself.
  const main = preferred.value === 'apple' ? 'vk' : preferred.value
  const sources: Source[] = ['engine', main, ...players.filter(id => id !== main && id !== 'apple')]
  let answered = false
  for (const source of sources) {
    // Each step also tells the site that this Studio is still at work.
    if (searchOpen.value || await report(order.id, { state: 'searching' }) !== 'ok') return undefined
    const result = cached(source, query) ?? await music!.action('search', source, query).catch(() => null)
    if (result) keep(source, query, result)
    if (source === main && result && (result.rows || result.error === 'empty')) answered = true
    const hit = result?.rows?.find(row => !row.unavailable && row.ticket && matchesOrder(order, row))
    if (hit) return hit
  }
  return answered ? null : undefined
}

export function rememberDrive(name: string) {
  try { localStorage.setItem('ozldmx.musicDrive', name) } catch { /* session only */ }
}
export function pickDrive(drives: readonly string[]) {
  const last = localStorage.getItem('ozldmx.musicDrive') ?? ''
  return drives.includes(last) ? last : drives.length === 1 ? drives[0]! : ''
}

async function deliver(order: Ny27Order, hit: Hit, drive: string) {
  const id = key(hit)
  if (!jobs.has(id) || ['error', 'unknown'].includes(jobs.get(id)!.state)) send(hit, drive)
  let told = '', at = 0, lost = 0
  for (const until = Date.now() + 15 * 60_000; Date.now() < until; await wait(700)) {
    const job = jobs.get(id)
    if (!job) break
    if (job.state === 'unknown' && lost++ < 8) {
      await wait(2500)
      send(hit, drive) // asks for the state again, never uploads a second copy
      continue
    }
    const state = job.state === 'queued' ? 'downloading' : job.state === 'unknown' ? 'error' : job.state as OrderTrackState
    const over = !ACTIVE.has(state)
    if (over || state !== told || Date.now() - at > 3000) {
      const answer = await report(order.id, { state, progress: over ? 1 : job.progress, hit })
      if (answer === 'ok') { told = state; at = Date.now() }
      else if (over && lost++ < 12) { await wait(5000); continue }
    }
    if (over) return
  }
  await report(order.id, { state: 'error', hit })
}

type Work = { force?: boolean; load?: boolean; hit?: Hit; drive?: string }
/** 'taken' means that another DJ, or this Studio already, works on the track. */
export async function work(order: Ny27Order, { force = false, load = false, hit, drive = '' }: Work) {
  if (!api?.setTrack || working.has(order.id)) return 'taken'
  working.add(order.id)
  try {
    const claim = await report(order.id, { state: 'searching', force })
    if (claim !== 'ok') {
      later.set(order.id, Date.now() + 30_000)
      return claim
    }
    const found = hit ?? await search(order)
    if (found === undefined) {
      later.set(order.id, Date.now() + (searchOpen.value ? 5000 : 180_000))
      await report(order.id, { state: 'none' })
    } else if (!found) await report(order.id, { state: 'missing' })
    else {
      const file = found.source === 'vk' || found.source === 'tidal'
      if (load && file && !drive) drive = pickDrive(await music!.action('drives').catch(() => []))
      if (load && (!file || drive)) await deliver(order, found, drive)
      else {
        await report(order.id, { state: 'found', hit: found })
        if (load) later.set(order.id, Date.now() + 60_000) // no drive to load to yet
      }
    }
    return 'ok'
  } finally {
    working.delete(order.id)
  }
}

function idle(order: Ny27Order) {
  const track = tracks.get(order.id)
  if (working.has(order.id) || (later.get(order.id) ?? 0) > Date.now()) return false
  if (!track || track.expired || track.mine && ACTIVE.has(track.state)) return true
  return autoLoad.value && track.state === 'found'
}

async function pump() {
  if (pumping || !api?.setTrack || !music || !queue.value.length) return
  pumping = true
  try {
    if (!await readTracks()) return
    while (true) {
      offline.value = !await readLibrary()
      if (offline.value || !autoFind.value || searchOpen.value) return
      const next = queue.value.find(idle)
      if (!next) return
      await work(next, { force: tracks.get(next.id)?.state === 'found', load: autoLoad.value })
    }
  } finally {
    pumping = false
  }
}

/** `orders` are the queued requests, the next one to play first. */
export function followOrders(control: Ny27OrdersControl | null, orders: Ref<readonly Ny27Order[]>, fresh: Ref<boolean>) {
  api = control
  if (!control?.tracks) return () => {}
  const stops = [
    watch([orders, fresh], () => {
      if (!fresh.value) return
      queue.value = orders.value
      void pump()
    }, { immediate: true }),
    watch([autoFind, autoLoad, searchOpen], () => void pump()),
    control.onTracks?.(() => void readTracks()),
  ]
  const timer = window.setInterval(() => void pump(), 30_000)
  return () => {
    window.clearInterval(timer)
    for (const stop of stops) stop?.()
  }
}
