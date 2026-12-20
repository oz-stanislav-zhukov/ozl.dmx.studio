import { ref } from 'vue'

// Several fixtures on one DMX address (two Spiders on A001): the plan can show
// each of them. Only a picture: the copies light up like the patched fixture,
// the patch and the DMX output never hear about them.
export type CopyPoint = { x: number; y: number }
// flip: which of them hang upside down, 0 is the patched one, 1.. the copies.
type Entry = { count: number; points: CopyPoint[]; flip?: number[] }
type Fixture = { universe: number; address: number; profile: string }

const KEY = 'ozldmx.stage-copies.v1'
export const MAX_COPIES = 8
const inside = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1

function clean(raw: unknown): Record<string, Entry> {
  const out: Record<string, Entry> = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  for (const [key, value] of Object.entries(raw).slice(0, 64)) {
    const row = value as Partial<Entry> | null
    if (!/^\d{1,5}:\d{1,3}:.{1,128}$/.test(key) || !Number.isInteger(row?.count) || row!.count! < 1 || row!.count! > MAX_COPIES) continue
    const flip = Array.isArray(row!.flip) ? [...new Set(row!.flip.filter(n => Number.isInteger(n) && n >= 0 && n < row!.count!))] : []
    if (row!.count! < 2 && !flip.length) continue
    const points = Array.isArray(row!.points) ? row!.points.filter(p => inside(p?.x) && inside(p?.y)).slice(0, MAX_COPIES - 1) : []
    out[key] = { count: row!.count!, points: points.map(p => ({ x: p.x, y: p.y })), ...(flip.length ? { flip } : {}) }
  }
  return out
}
function read() {
  try { return clean(JSON.parse(localStorage.getItem(KEY) ?? '{}')) } catch { return {} }
}
export const stageCopies = ref(read())
function save(next: Record<string, Entry>) {
  stageCopies.value = next
  try { localStorage.setItem(KEY, JSON.stringify(next)) } catch { /* this session only */ }
}
window.addEventListener('storage', event => { if (event.key === KEY) stageCopies.value = read() })

// Fixtures on the plan in 3D (default) or the older flat pictures.
const VIEW_KEY = 'ozldmx.stage-3d'
const readView = () => { try { return localStorage.getItem(VIEW_KEY) !== 'off' } catch { return true } }
export const stage3d = ref(readView())
export function setStage3d(on: boolean) {
  stage3d.value = on
  try { localStorage.setItem(VIEW_KEY, on ? 'on' : 'off') } catch { /* this session only */ }
}
window.addEventListener('storage', event => { if (event.key === VIEW_KEY) stage3d.value = readView() })

export const copyKey = (f: Fixture) => f.universe + ':' + f.address + ':' + f.profile
export const copyCount = (f: Fixture) => stageCopies.value[copyKey(f)]?.count ?? 1

export function setCopyCount(f: Fixture, count: number) {
  const n = Math.max(1, Math.min(MAX_COPIES, Math.round(count))), key = copyKey(f)
  const next = { ...stageCopies.value }
  const flip = (next[key]?.flip ?? []).filter(i => i < n)
  if (n === 1 && !flip.length) delete next[key]
  else next[key] = { count: n, points: (next[key]?.points ?? []).slice(0, n - 1), ...(flip.length ? { flip } : {}) }
  save(next)
}

// A copy that was never moved stands to the right of the one before it.
export function copyPoint(f: Fixture, i: number, base: CopyPoint): CopyPoint {
  const saved = stageCopies.value[copyKey(f)]?.points[i]
  if (saved) return saved
  const x = base.x + .14 * (i + 1)
  return { x: x <= .95 ? x : Math.max(.05, base.x - .14 * (i + 1)), y: base.y }
}

export function placeCopy(f: Fixture, i: number, point: CopyPoint, base: CopyPoint) {
  const key = copyKey(f), entry = stageCopies.value[key]
  if (!entry) return
  const points = Array.from({ length: entry.count - 1 }, (_, n) => n === i ? point : copyPoint(f, n, base))
  save({ ...stageCopies.value, [key]: { ...entry, points } })
}

export const isFlipped = (f: Fixture, i: number) => !!stageCopies.value[copyKey(f)]?.flip?.includes(i)

export function toggleFlip(f: Fixture, i: number) {
  const key = copyKey(f), entry = stageCopies.value[key] ?? { count: 1, points: [] }
  const flip = isFlipped(f, i) ? (entry.flip ?? []).filter(n => n !== i) : [...(entry.flip ?? []), i]
  const next = { ...stageCopies.value }
  if (entry.count < 2 && !flip.length) delete next[key]
  else next[key] = { count: entry.count, points: entry.points, ...(flip.length ? { flip } : {}) }
  save(next)
}
