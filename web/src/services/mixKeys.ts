import { onScopeDispose } from 'vue'
import { manualTargetKey, type ManualTarget } from './manualControl'
import { readFixtureManualAck, type FixtureManualWireCommand } from './fixtureManualWire'

// Keys over a fixture that stays in Auto. The helper drops a key nobody
// repeats, so held ones are sent again; a failed send is never replayed.
const REPEAT_MS = 800
const SEND_GAP_MS = 30

type Queue = {
  target: ManualTarget
  held: Map<number, number>
  values: Map<number, number | null>
  after: Map<number, null>
  busy: boolean
  timer?: ReturnType<typeof setTimeout>
}

export function useMixKeys(send: (body: FixtureManualWireCommand) => Promise<unknown>) {
  const queues = new Map<string, Queue>()
  let disposed = false

  async function pump(queue: Queue) {
    if (queue.busy || disposed) return
    clearTimeout(queue.timer)
    queue.timer = undefined
    if (!queue.values.size) {
      if (!queue.held.size) return void queues.delete(manualTargetKey(queue.target))
      queue.values = new Map(queue.held)
    }
    const { patchRevision, universe, address, profile } = queue.target
    const body: FixtureManualWireCommand = {
      action: 'fixture-manual', op: 'mix', patchRevision, fixture: { universe, address, profile },
      channels: Object.fromEntries(queue.values),
    }
    queue.values = queue.after
    queue.after = new Map()
    queue.busy = true
    try {
      if (readFixtureManualAck(await send(body), body)?.mode !== 'music') queue.held.clear()
    } catch {
      queue.held.clear()
    } finally {
      queue.busy = false
    }
    if (disposed) return
    queue.timer = setTimeout(() => void pump(queue), queue.values.size ? SEND_GAP_MS : REPEAT_MS)
  }

  function set(target: ManualTarget, channel: number, value: number | null) {
    const key = manualTargetKey(target)
    let queue = queues.get(key)
    if (!queue) queues.set(key, queue = { target: { ...target }, held: new Map(), values: new Map(), after: new Map(), busy: false })
    if (value === null) {
      queue.held.delete(channel)
      // A quick tap still has to reach the fixture before it ends.
      if (typeof queue.values.get(channel) === 'number') queue.after.set(channel, null)
      else queue.values.set(channel, null)
    } else {
      queue.held.set(channel, value)
      queue.values.set(channel, value)
      queue.after.delete(channel)
    }
    const current = queue
    queueMicrotask(() => { if (current.values.size) void pump(current) })
  }

  onScopeDispose(() => {
    disposed = true
    for (const queue of queues.values()) clearTimeout(queue.timer)
    queues.clear()
  })
  return { set }
}
export type MixKeys = ReturnType<typeof useMixKeys>
