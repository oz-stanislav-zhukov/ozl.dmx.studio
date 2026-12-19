import { computed, onScopeDispose, shallowReactive, watch } from 'vue'
import type { useShowStore } from '../stores/show'
import { validPanelEdit } from './reviewedPanel'
import { fixtureManualAction, fixtureSourceAction } from './api'
import { useMixKeys } from './mixKeys'
import { useHeldLooks } from './heldLooks'
import { createManualEntry } from './manualEntry'
import { useRawFaders } from './rawFaders'
import { useScopedManualSource } from './scopedManualSource'
import {
  allowedManualOp, createFixtureManualControl, isManualHeadAxis, manualAxisStepRequest, manualDeviceTarget, manualTaken, manualTargetKey, manualUpdate,
  type ManualCommand, type ManualResult, type ManualTarget,
} from './manualControl'
import {
  fixtureManualError, fixtureTriplet, readFixtureManualAck, readFixtureManualStatus,
  type FixtureManualWireCommand,
} from './fixtureManualWire'

interface Lease {
  target: ManualTarget
  token: string
  owner: string
  expires: number
  renewAt: number
  confirmed: boolean
}

const fail = (error: Exclude<ManualResult, { ok: true }>['error']): ManualResult => ({ ok: false, error })
const success: ManualResult = { ok: true }

export function useStudioFixtureManual(show: ReturnType<typeof useShowStore>) {
  const leases = shallowReactive(new Map<string, Lease>())
  const work = new Map<string, Promise<ManualResult>>()
  const requests = new Set<AbortController>()
  const waiting = new Set<(result: ManualResult) => void>()
  let disposed = false

  const authority = computed(() => readFixtureManualStatus(show.status, show.connected,
    (key, owner) => leases.get(key)?.owner === owner))
  const snapshot = computed(() => {
    const status = authority.value?.snapshot
    if (!status || !show.busy) return status ?? null
    return { ...status, fixtures: status.fixtures.map(fixture => ({
      ...fixture, allowed: { ...fixture.allowed, capture: false, release: false, write: false },
    })) }
  })

  function readTarget(target: ManualTarget) {
    const key = manualTargetKey(target)
    return snapshot.value?.fixtures.find(fixture => manualTargetKey(fixture.target) === key)
  }

  function forgetObsolete() {
    const state = authority.value
    for (const [key, lease] of leases) {
      // A dropped link says nothing about the lease: the helper still holds it,
      // and without this key our own fixture would look taken by someone else.
      if (performance.now() >= lease.expires || show.connected && (!state?.snapshot.running ||
          state.revision !== lease.target.patchRevision || lease.confirmed && state.owners.get(key) !== lease.owner)) {
        leases.delete(key)
      } else if (show.connected && !lease.confirmed && !work.has(key) && state?.owners.get(key) === lease.owner) {
        leases.set(key, { ...lease, confirmed: true })
      }
    }
  }
  watch([() => show.status, () => show.connected], forgetObsolete)

  function recordLease(target: ManualTarget, owner: string, token: string, ttl: number, confirmed: boolean) {
    const at = performance.now()
    leases.set(manualTargetKey(target), {
      target, owner, token, confirmed, expires: at + ttl,
      renewAt: at + Math.min(5000, Math.max(250, ttl / 3)),
    })
  }

  function serialize(target: ManualTarget, run: () => Promise<ManualResult>): Promise<ManualResult> {
    const key = manualTargetKey(target)
    const task = (work.get(key) ?? Promise.resolve(success)).catch(() => fail('failed')).then(run)
    work.set(key, task)
    void task.finally(() => { if (work.get(key) === task) work.delete(key) }).catch(() => {})
    return task
  }

  async function wire(body: FixtureManualWireCommand) {
    const controller = new AbortController()
    requests.add(controller)
    try { return await fixtureManualAction(body, controller.signal) }
    finally { requests.delete(controller) }
  }

  function confirmAfterAck(command: ManualCommand, owner?: string, before?: string): Promise<ManualResult> {
    const previous = show.status
    return new Promise(resolve => {
      const key = manualTargetKey(command.target)
      let done = false
      let timer: ReturnType<typeof setTimeout> | undefined
      let unwatch: (() => void) | undefined
      const finish = (result: ManualResult) => {
        if (done) return
        done = true
        clearTimeout(timer)
        unwatch?.()
        waiting.delete(finish)
        resolve(result)
      }
      const check = () => {
        if (disposed || !show.connected) return finish(fail('offline'))
        if (show.status === previous) return
        const latest = authority.value
        if (!latest || latest.revision !== command.target.patchRevision) return finish(fail('invalid'))
        if (!latest.snapshot.running) return finish(fail('stopped'))
        const current = latest.snapshot.fixtures.find(fixture => manualTargetKey(fixture.target) === key)
        if (!current) return finish(fail('invalid'))
        const actualOwner = latest.owners.get(key)
        if (command.op === 'release' || command.op === 'auto') {
          if (current.owner === 'music' && !actualOwner &&
              (command.op !== 'auto' || current.autoHead?.enabled === true)) finish(success)
          else if (actualOwner && actualOwner !== owner) finish(fail('conflict'))
        } else if (actualOwner && actualOwner === owner) {
          if (command.op === 'update' && command.panel) {
            const lane = current.reviewedPanels?.[command.panel.axis]
            if (lane?.mode !== command.panel.mode || (command.panel.target !== undefined &&
              lane.value !== command.panel.target)) return
          }
          finish(success)
        } else if (actualOwner && actualOwner !== before) {
          finish(fail('conflict'))
        }
      }
      waiting.add(finish)
      unwatch = watch([() => show.status, () => show.connected], check, { flush: 'sync' })
      timer = setTimeout(() => finish(fail('failed')), 4200)
      show.refreshAfterFixtureAction()
      check()
    })
  }

  const looks = useHeldLooks(wire)
  const entry = createManualEntry(show, looks.of)

  async function request(command: ManualCommand): Promise<ManualResult> {
    if (disposed || document.hidden || !show.connected) return fail('offline')
    if (show.busy) return fail('busy')
    const key = manualTargetKey(command.target)
    const fixture = readTarget(command.target)
    if (!fixture || !snapshot.value) return fail('invalid')
    if (!snapshot.value.running) return fail('stopped')
    if (!allowedManualOp(snapshot.value, fixture, command.op)) return fail(fixture.owner === 'manual-other' ? 'conflict' : 'locked')

    const lease = leases.get(key)
    const useLease = command.op !== 'takeover' && (command.op !== 'auto' || fixture.owner === 'manual-self')
    if (useLease && (!lease?.confirmed || lease.expires <= performance.now())) return fail('expired')
    const values = command.op === 'update' ? manualUpdate(fixture, command.values) : null
    const panel = command.op === 'update' ? command.panel : undefined
    if (panel && (!validPanelEdit(fixture.reviewedPanels, panel) || values || command.op !== 'update' || command.axisStep)) return fail('invalid')
    if (command.op === 'update' && !values && !panel) return fail('invalid')
    const axisStep = command.op === 'update' ? command.axisStep : undefined
    if (axisStep && (!values || manualAxisStepRequest(fixture, values)?.from !== axisStep.from)) return fail('invalid')
    const body: FixtureManualWireCommand = {
      action: 'fixture-manual', op: command.op,
      patchRevision: command.target.patchRevision, fixture: fixtureTriplet(command.target),
    }
    if (useLease) body.leaseToken = lease!.token
    const before = manualTaken(fixture) ? authority.value?.owners.get(key) : undefined
    if (command.op === 'takeover' && manualTaken(fixture)) body.force = true
    else if (command.op === 'takeover' && fixture.devicePosition?.capture && !fixture.directHead) body.axisDrive = 'fixture'
    if (command.op === 'takeover' && !manualTaken(fixture)) {
      const channels = entry.channels(fixture)
      if (channels) body.channels = channels
    }
    if (values) body.values = values
    if (panel) body.panelPosition = panel
    if (axisStep) body.axisStep = axisStep
    if (values && fixture.devicePosition && Object.keys(values).some(isManualHeadAxis)) {
      const deviceTarget = manualDeviceTarget(fixture, values)
      if (!deviceTarget || axisStep) return fail('locked')
      body.deviceTarget = deviceTarget
    }

    try {
      const ack = readFixtureManualAck(await wire(body), body, lease?.owner)
      if (!ack || disposed) {
        show.refreshAfterFixtureAction()
        return fail('failed')
      }
      if (ack.mode === 'manual') {
        const token = ack.token ?? lease?.token
        if (!token) return fail('failed')
        recordLease(command.target, ack.owner, token, ack.leaseMs, command.op === 'update')
      }
      const result = await confirmAfterAck(command, ack.mode === 'manual' ? ack.owner : lease?.owner, before)
      if (!result.ok) {
        // Unanswered is not refused: the next status decides about the lease.
        if (result.error !== 'offline' && result.error !== 'failed') leases.delete(key)
      } else if (command.op === 'release' || command.op === 'auto') leases.delete(key)
      else {
        const latest = leases.get(key)
        if (latest) leases.set(key, { ...latest, confirmed: true })
      }
      return result
    } catch (error) {
      const reason = fixtureManualError(error, show.connected)
      if (reason === 'expired' || reason === 'conflict') leases.delete(key)
      show.refreshAfterFixtureAction()
      return fail(reason)
    }
  }

  async function renew(key: string): Promise<ManualResult> {
    const lease = leases.get(key)
    const state = authority.value
    if (!lease?.confirmed || !state || disposed || document.hidden || show.busy || !show.connected ||
        !state.snapshot.running || state.owners.get(key) !== lease.owner) return fail('offline')
    const body: FixtureManualWireCommand = {
      action: 'fixture-manual', op: 'update', patchRevision: lease.target.patchRevision,
      fixture: fixtureTriplet(lease.target), leaseToken: lease.token, values: {},
    }
    try {
      const ack = readFixtureManualAck(await wire(body), body, lease.owner)
      if (disposed || leases.get(key) !== lease) return fail('expired')
      if (ack?.mode !== 'manual') {
        leases.delete(key)
        show.refreshAfterFixtureAction()
        return fail('expired')
      }
      recordLease(lease.target, lease.owner, lease.token, ack.leaseMs, true)
      return success
    } catch (error) {
      const reason = fixtureManualError(error, show.connected)
      if (reason !== 'offline' && reason !== 'failed') leases.delete(key)
      else if (leases.get(key) === lease) leases.set(key, { ...lease, renewAt: performance.now() + 2000 })
      show.refreshAfterFixtureAction()
      return fail(reason)
    }
  }

  const timer = setInterval(() => {
    if (document.hidden || disposed || show.busy) return
    forgetObsolete()
    for (const [key, lease] of leases) {
      if (lease.confirmed && lease.renewAt <= performance.now() && !work.has(key)) {
        void serialize(lease.target, () => renew(key))
      }
    }
  }, 1000)

  onScopeDispose(() => {
    disposed = true
    clearInterval(timer)
    for (const request of requests) request.abort()
    for (const finish of waiting) finish(fail('offline'))
    leases.clear()
  })

  const control = createFixtureManualControl({ snapshot, execute: command => serialize(command.target, () => request(command)) })
  const sources = useScopedManualSource(show, (target, field) => {
    const key = manualTargetKey(target)
    const lease = leases.get(key)
    const fixture = readTarget(target)
    if (!lease?.confirmed || lease.expires <= performance.now() || !fixture ||
        fixture.owner !== 'manual-self' || fixture.transitioning || !fixture.allowed.write ||
        !fixture.fields[field] || authority.value?.owners.get(key) !== lease.owner) return null
    return { token: lease.token, owner: lease.owner, source: fixture.audio?.[field]?.source ?? 'manual' }
  }, fixtureSourceAction)
  const raw = useRawFaders(control, {
    token: target => {
      const lease = leases.get(manualTargetKey(target))
      return lease?.confirmed && lease.expires > performance.now() ? { token: lease.token, owner: lease.owner } : null
    },
    send: wire,
    renewed: (target, ack) => {
      const lease = leases.get(manualTargetKey(target))
      if (lease?.owner === ack.owner) recordLease(target, lease.owner, lease.token, ack.leaseMs, true)
    },
  })
  return { ...control, sources, raw, mix: useMixKeys(wire), looks, entry }
}
