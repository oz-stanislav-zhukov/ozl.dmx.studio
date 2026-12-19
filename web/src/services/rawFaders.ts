import { onScopeDispose, type InjectionKey } from 'vue'
import { allowedManualOp, manualTaken, manualTargetKey, type FixtureManualControl, type ManualTarget } from './manualControl'
import { readFixtureManualAck, type FixtureManualAck, type FixtureManualWireCommand } from './fixtureManualWire'

// Direct faders. Moving one takes its fixture into Manual and then sends the
// newest byte of every moved channel, one request at a time. null hands a
// channel back to its source, 'auto' to the show. Nothing is replayed after a lost lease.
const SEND_GAP_MS = 40
const WAIT_MS = 4000

export type RawValue = number | null | 'auto'
type Queue = {
  target: ManualTarget
  values: Map<number, RawValue>
  after: Map<number, RawValue> // waits until the value before it was sent
  since: number
  busy: boolean
  timer?: ReturnType<typeof setTimeout>
}
type Access = {
  token: (target: ManualTarget) => { token: string; owner: string } | null
  send: (body: FixtureManualWireCommand) => Promise<unknown>
  renewed: (target: ManualTarget, ack: Extract<FixtureManualAck, { mode: 'manual' }>) => void
}

export function useRawFaders(control: FixtureManualControl, access: Access) {
  const queues = new Map<string, Queue>()
  let disposed = false

  function drop(key: string) {
    clearTimeout(queues.get(key)?.timer)
    queues.delete(key)
  }
  function again(key: string, queue: Queue, ms: number) {
    clearTimeout(queue.timer)
    queue.timer = setTimeout(() => {
      queue.timer = undefined
      void pump(key)
    }, ms)
  }

  async function pump(key: string) {
    const queue = queues.get(key)
    if (!queue || queue.busy || queue.timer !== undefined || disposed) return
    const fixture = control.fixtures.value.find(f => manualTargetKey(f.target) === key)
    const state = control.snapshot.value
    if (!fixture || !state?.connected || !state.running || document.hidden ||
        manualTaken(fixture) && !fixture.forceable || performance.now() - queue.since > WAIT_MS) return drop(key)
    const lease = access.token(queue.target)
    if (fixture.owner !== 'manual-self' || !lease) {
      if (allowedManualOp(state, fixture, 'takeover') && !control.pending.has(key)) {
        queue.busy = true
        await control.run(queue.target, 'takeover')
        queue.busy = false
        if (control.errors.has(key)) return drop(key)
      }
      return again(key, queue, 60)
    }
    const { patchRevision, universe, address, profile } = queue.target
    const body: FixtureManualWireCommand = {
      action: 'fixture-manual', op: 'raw', patchRevision, fixture: { universe, address, profile },
      leaseToken: lease.token, channels: Object.fromEntries(queue.values),
    }
    queue.values = queue.after
    queue.after = new Map()
    queue.busy = true
    try {
      const ack = readFixtureManualAck(await access.send(body), body, lease.owner)
      if (ack?.mode !== 'manual') return drop(key)
      access.renewed(queue.target, ack)
    } catch {
      return drop(key)
    } finally {
      queue.busy = false
    }
    if (queue.values.size) {
      queue.since = performance.now()
      again(key, queue, SEND_GAP_MS)
    } else drop(key)
  }

  function set(target: ManualTarget, channel: number, value: RawValue, later = false) {
    const key = manualTargetKey(target)
    let queue = queues.get(key)
    if (!queue) queues.set(key, queue = { target: { ...target }, values: new Map(), after: new Map(), since: performance.now(), busy: false })
    if (later && queue.values.has(channel)) queue.after.set(channel, value)
    else {
      queue.values.set(channel, value)
      queue.after.delete(channel)
    }
    // After this turn, so one key on several channels is one command.
    if (!queue.busy && queue.timer === undefined) queueMicrotask(() => void pump(key))
  }

  onScopeDispose(() => {
    disposed = true
    for (const key of [...queues.keys()]) drop(key)
  })
  // The fixture goes back to the show: nothing queued may take it over again.
  return { set, clear: (target: ManualTarget) => drop(manualTargetKey(target)) }
}

export type RawFaders = ReturnType<typeof useRawFaders>
export const rawFadersKey: InjectionKey<RawFaders> = Symbol('studio.rawFaders')
