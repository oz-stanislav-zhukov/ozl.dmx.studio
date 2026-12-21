export type Ny27OrderStatus = 'queued' | 'played' | 'canceled'
export type Ny27OrderCode =
  | 'not-configured' | 'storage-unavailable' | 'storage-error' | 'rejected' | 'signed-out'
  | 'service-disabled' | 'rate-limited' | 'busy' | 'unavailable' | 'protocol-error'
  | 'invalid-input' | 'stale' | 'not-found' | 'transition' | 'unknown-outcome'

export interface Ny27Order {
  id: string
  title: string
  artist: string
  name: string
  status: Ny27OrderStatus
  createdAt: number
  revision: number
}

export type OrderTrackState = 'searching' | 'downloading' | 'uploading' | 'analyzing' | 'importing' |
  'found' | 'missing' | 'done' | 'raw' | 'saved' | 'listed' | 'error'
/** Where the track of a request stands. Shared by every Studio through the site. */
export interface OrderTrack {
  id: string
  state: OrderTrackState
  progress: number
  source: '' | 'library' | 'engine' | 'vk' | 'tidal' | 'apple'
  label: string
  mine: boolean
  expired: boolean
}
export type OrderTrackReport = Omit<OrderTrack, 'state' | 'mine' | 'expired'> & { state: OrderTrackState | 'none'; force: boolean }

export type Ny27OrdersResult<T> = { ok: true; value: T } | { ok: false; code: Ny27OrderCode }

export interface Ny27Site { stream: boolean; orders: boolean }
export interface Ny27OrdersControl {
  status(): Promise<Ny27OrdersResult<{ authenticated: true }>>
  list(): Promise<Ny27OrdersResult<{ requests: readonly Ny27Order[] }>>
  setStatus(input: { id: string; revision: number; status: Ny27OrderStatus }):
    Promise<Ny27OrdersResult<{ request: Ny27Order }>>
  /** Site delete (archive). Older desktop shells don't have it. */
  archive?(input: { id: string; revision: number }): Promise<Ny27OrdersResult<{ id: string }>>
  tracks?(): Promise<Ny27OrdersResult<{ tracks: readonly OrderTrack[] }>>
  site?(): Promise<Ny27OrdersResult<Ny27Site>>
  setSite?(value: Ny27Site): Promise<Ny27OrdersResult<Ny27Site>>
  setTrack?(report: OrderTrackReport): Promise<{ ok: true; value: { track: OrderTrack | null } } | { ok: false; code: string }>
  onTracks?(callback: () => void): () => void
  /** Live queue pings from the site's SSE feed; returns an unsubscribe. */
  onChanged?(callback: () => void): () => void
}

const privateRowsUnavailable = new Set<Ny27OrderCode>([
  'not-configured', 'storage-unavailable', 'storage-error', 'rejected', 'signed-out', 'service-disabled',
])

export function getNy27OrdersControl(scope: Window = window): Ny27OrdersControl | null {
  const orders = (scope as Window & { ozlNy27Orders?: Ny27OrdersControl }).ozlNy27Orders
  return orders && typeof orders.status === 'function' && typeof orders.list === 'function' &&
    typeof orders.setStatus === 'function' ? orders : null
}

export function mustClearNy27Rows(code: Ny27OrderCode): boolean {
  return privateRowsUnavailable.has(code)
}

export function canSetNy27Status(current: Ny27OrderStatus, target: Ny27OrderStatus): boolean {
  return current === 'queued'
    ? target === 'played' || target === 'canceled'
    : (current === 'played' || current === 'canceled') && target === 'queued'
}

export function ny27OrderGroup(rows: readonly Ny27Order[], status: Ny27OrderStatus): Ny27Order[] {
  // The admin API returns most recent submission first, including stable same-ms order.
  // Incoming requests play in submission order; history uses the submitted-on date.
  const group = rows.filter(order => order.status === status)
  return status === 'queued' ? group.reverse() : group
}

function duplicateKey(order: Ny27Order): string {
  function fold(value: string) {
    return value.normalize('NFC').trim().toLowerCase().replace(/\s+/gu, ' ')
  }
  return JSON.stringify([fold(order.title), fold(order.artist)])
}

export function ny27DuplicateRequests(rows: readonly Ny27Order[]): Set<string> {
  const seen = new Set<string>()
  const duplicates = new Set<string>()
  for (const order of rows) {
    const key = duplicateKey(order)
    if (seen.has(key)) duplicates.add(order.id)
    seen.add(key)
  }
  return duplicates
}

export function nextNy27OrderId(before: readonly Ny27Order[], id: string): string | undefined {
  const index = before.findIndex(order => order.id === id)
  if (index < 0) return undefined
  return (before[index + 1] ?? before[index - 1])?.id
}
