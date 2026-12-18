import { onScopeDispose, shallowReactive, watch, type InjectionKey } from 'vue'
import type { useShowStore } from '../stores/show'
import { manualTargetKey, type ManualTarget } from './manualControl'
import { canCommitManualSource, draftManualAudioSource, isManualAudioField, isManualAudioSource,
  type ManualAudioField, type ManualAudioFixture, type ManualSourceChoice } from './manualChannelAudio'

export type SourceRequest = {
  action: 'fixture-manual-source'; patchRevision: string; fixture: ManualAudioFixture
  field: ManualAudioField; before: ManualSourceChoice; source: ManualSourceChoice; leaseToken: string
}
type Access = { owner: string; token: string; source: ManualSourceChoice }
type Ticket = {
  target: ManualTarget; field: ManualAudioField; choice: ManualSourceChoice; owner: string; token: string
  draftAtClick: ManualSourceChoice; abort: AbortController; timer?: ReturnType<typeof setTimeout>
  ack: boolean; snapshotAtAck?: unknown
}
const slot = (target: ManualTarget, field: ManualAudioField) => manualTargetKey(target) + ':' + field
const object = (v: unknown) => v !== null && typeof v === 'object' ? v as Record<string, unknown> : null
function matchesAck(raw: unknown, body: SourceRequest, owner: string) {
  const ack = object(raw)
  const target = object(ack?.fixture)
  return ack?.applied === true && ack.patchRevision === body.patchRevision && ack.field === body.field &&
    ack.source === body.source && ack.leaseOwnerId === owner && target?.profile === body.fixture.profile &&
    target.address === body.fixture.address && target.universe === body.fixture.universe
}

export function useScopedManualSource(show: ReturnType<typeof useShowStore>,
  access: (target: ManualTarget, field: ManualAudioField) => Access | null,
  send: (body: SourceRequest, signal: AbortSignal) => Promise<unknown>) {
  const tickets = new Map<string, Ticket>()
  const pending = shallowReactive(new Map<string, ManualSourceChoice>())
  const errors = shallowReactive(new Map<string, boolean>())
  const failed = new Map<string, Ticket>()
  let disposed = false

  function live(target: ManualTarget, field: ManualAudioField) {
    if (disposed || document.hidden || !show.connected || !show.status?.running ||
        show.status.patchRevision !== target.patchRevision || !canCommitManualSource(show.status)) return null
    return access(target, field)
  }
  function end(id: string, ticket: Ticket, reportFailure = false) {
    if (tickets.get(id) !== ticket) return
    tickets.delete(id)
    pending.delete(id)
    clearTimeout(ticket.timer)
    ticket.abort.abort()
    if (reportFailure) {
      failed.set(id, ticket)
      errors.set(id, true)
    }
  }
  function check() {
    // A failed acknowledgment does not prove that the device rejected a write.
    // Let a later, independent status clear the warning; never replay it.
    for (const [id, ticket] of failed) {
      const current = live(ticket.target, ticket.field)
      if (!current || current.owner !== ticket.owner || current.token !== ticket.token ||
          current.source === ticket.choice) {
        if (current?.owner === ticket.owner && current.token === ticket.token && current.source === ticket.choice) {
          show.settleManualSource(ticket.target, ticket.field, ticket.choice, ticket.draftAtClick)
        }
        failed.delete(id)
        errors.delete(id)
      }
    }
    for (const [id, ticket] of tickets) {
      const current = live(ticket.target, ticket.field)
      if (!current || current.owner !== ticket.owner || current.token !== ticket.token) {
        end(id, ticket)
      } else if (ticket.ack && show.status !== ticket.snapshotAtAck && current.source === ticket.choice) {
        show.settleManualSource(ticket.target, ticket.field, ticket.choice, ticket.draftAtClick)
        end(id, ticket)
      }
    }
  }
  const unwatch = watch([() => show.status, () => show.connected], check, { flush: 'sync' })
  function reset() {
    for (const [id, ticket] of tickets) end(id, ticket)
    errors.clear()
    failed.clear()
  }
  const visibility = () => { if (document.hidden) reset() }
  document.addEventListener('visibilitychange', visibility)
  window.addEventListener('pagehide', reset)
  onScopeDispose(() => {
    disposed = true
    unwatch()
    reset()
    document.removeEventListener('visibilitychange', visibility)
    window.removeEventListener('pagehide', reset)
  })

  async function choose(target: ManualTarget, field: ManualAudioField, choice: ManualSourceChoice) {
    if (show.busy || !isManualAudioField(field) || (choice !== 'manual' && !isManualAudioSource(choice))) return
    const current = live(target, field)
    if (!current) return
    const id = slot(target, field)
    if (tickets.has(id)) return
    errors.delete(id)
    failed.delete(id)
    if (current.source === choice) return
    const ticket: Ticket = { target: { ...target }, field, choice, owner: current.owner, token: current.token,
      draftAtClick: draftManualAudioSource(show.draft, target, field), abort: new AbortController(), ack: false }
    tickets.set(id, ticket)
    pending.set(id, choice)
    ticket.timer = setTimeout(() => end(id, ticket, true), 7500)
    const body: SourceRequest = { action: 'fixture-manual-source', patchRevision: target.patchRevision,
      fixture: { universe: target.universe, address: target.address, profile: target.profile },
      field, before: current.source, source: choice, leaseToken: current.token }
    try {
      const ack = await send(body, ticket.abort.signal)
      if (tickets.get(id) !== ticket) return
      const after = live(target, field)
      if (!after || after.owner !== current.owner || after.token !== current.token) return end(id, ticket)
      if (!matchesAck(ack, body, current.owner)) return end(id, ticket, true)
      ticket.snapshotAtAck = show.status
      ticket.ack = true
      show.refreshAfterFixtureAction() // Confirm via the normal poller; never resend the write.
      check()
    } catch {
      end(id, ticket, true)
    }
  }
  return { choose, slot, pending, errors }
}
export const scopedManualSourceKey: InjectionKey<ReturnType<typeof useScopedManualSource>> = Symbol('manual audio source commit')
