import { monitorFrames } from '../../components/monitor/monitorData'
import type { useShowStore } from '../../stores/show'
import { allowedManualOp, manualTargetKey, type FixtureManualControl, type ManualFixtureState, type ManualTarget } from '../manualControl'
import { type ManualAudioField, type ManualSourceChoice } from '../manualChannelAudio'
import type { HeldLooks } from '../heldLooks'
import { channelField, lightChannels, type ManualEntry } from '../manualEntry'
import type { MixKeys } from '../mixKeys'
import type { RawFaders, RawValue } from '../rawFaders'
import type { useScopedManualSource } from '../scopedManualSource'
import { fixturePlace, type Bind, type BindItem, type BindPart, type ChannelWish } from './model'
import { groupIdOf, stepPlaces } from '../fixtureGroups'

export type BindError = 'offline' | 'stopped' | 'missing' | 'failed'
export type Run = {
  signal: AbortSignal
  velocity: number
  stack: readonly string[]
  nested: boolean // started by another bind, not by the owner
  lanes: Map<string, Promise<void>> // steps of one fixture keep their order, different fixtures go at once
  tasks: Promise<void>[]
  overlays: Map<string, { target: ManualTarget; channel: number }> // played over Auto, given back at the end
  fail: (error: unknown) => void
}
type Parts = {
  show: ReturnType<typeof useShowStore>
  control: FixtureManualControl
  raw: RawFaders
  mix: MixKeys
  sources: ReturnType<typeof useScopedManualSource>
  looks: HeldLooks
  entry: ManualEntry
  find: (id: string) => Bind | undefined
  stop: (id: string) => Promise<void> | null // null: that bind is not on
}

const TICK_MS = 40
const PATIENCE_MS = 5000
const SENT_MS = 1500 // a sent byte is fresher than the status for this long
export class BindFailure extends Error {
  readonly reason: BindError
  constructor(reason: BindError) {
    super(reason)
    this.reason = reason
  }
}
class Aborted extends Error {}

export function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new Aborted())
    const stop = () => { clearTimeout(timer); reject(new Aborted()) }
    const timer = setTimeout(() => { signal.removeEventListener('abort', stop); resolve() }, ms)
    signal.addEventListener('abort', stop, { once: true })
  })
}

export function createRunner({ show, control, raw, mix, sources, looks, entry, find, stop }: Parts) {
  const sent = new Map<string, { value: number; at: number }>()
  // Looks switched on by a scenario, and the faders they took over in Manual.
  const heldLooks = new Map<string, { target: ManualTarget; owner: Run['overlays']; back: Map<number, RawValue> }>()

  function look(place: string): ManualFixtureState {
    if (!show.connected) throw new BindFailure('offline')
    if (!show.status?.running) throw new BindFailure('stopped')
    const fixture = control.fixtures.value.find(f => fixturePlace(f.target) === place)
    if (!fixture) throw new BindFailure('missing')
    return fixture
  }
  // Waits for the status to agree; a short gap in the link is not an error.
  async function until(run: Run, test: () => boolean | Promise<boolean>) {
    const end = performance.now() + PATIENCE_MS
    for (;;) {
      if (run.signal.aborted) throw new Aborted()
      try {
        if (await test()) return
      } catch (error) {
        if (!(error instanceof BindFailure) || error.reason !== 'offline' || performance.now() > end) throw error
      }
      if (performance.now() > end) throw new BindFailure('failed')
      await pause(TICK_MS, run.signal)
    }
  }

  async function ensure(run: Run, place: string, wanted: 'auto' | 'manual') {
    await until(run, async () => {
      const fixture = look(place)
      // Another takeover still on its way would land after this step.
      if (control.pending.has(manualTargetKey(fixture.target))) return false
      if (wanted === 'auto') raw.clear(fixture.target)
      if (fixture.owner === (wanted === 'auto' ? 'music' : 'manual-self')) return true
      const op = wanted === 'auto' && fixture.owner === 'manual-self' ? 'release' : 'takeover'
      if (allowedManualOp(control.snapshot.value, fixture, op)) await control.run(fixture.target, op)
      return false
    })
  }

  function giveBack(run: Run, place: string, channel?: number) {
    for (const [slot, { target, channel: own }] of run.overlays) {
      if (fixturePlace(target) !== place || channel !== undefined && channel !== own) continue
      run.overlays.delete(slot)
      mix.set(target, own, null)
    }
  }

  async function setChannel(run: Run, place: string, channel: number, wish: ChannelWish) {
    let fixture = look(place)
    const fromShow = fixture.owner === 'music'
    const field = channelField(show, fixture.target, channel)
    const follows = fromShow || fixture.channelsFollow?.includes(channel) === true
    giveBack(run, place, channel)
    if (wish === 'auto' && fromShow) return
    await entry.keepShow(fixture.target, () => ensure(run, place, 'manual'))
    fixture = look(place)
    const auto = wish === 'toggle' ? !follows : wish === 'auto'
    if (!auto && field) return setSource(run, place, channel, field, wish === 'auto' || wish === 'toggle' ? 'manual' : wish)
    if (!fixture.channelsAuto?.includes(channel)) throw new BindFailure('missing')
    const value: RawValue = auto ? 'auto' : null
    raw.set(fixture.target, channel, value)
    await until(run, () => look(place).channelsFollow?.includes(channel) === auto)
  }
  async function setSource(run: Run, place: string, channel: number, field: ManualAudioField, choice: ManualSourceChoice) {
    await until(run, async () => {
      const fixture = look(place)
      if (fixture.owner !== 'manual-self') throw new BindFailure('failed')
      if (sources.pending.has(sources.slot(fixture.target, field)) || show.busy) return false
      if ((fixture.audio?.[field]?.source ?? 'manual') === choice) {
        // Let go of the fader, or take the channel from the show.
        if (choice !== 'manual' || fixture.channelsFollow?.includes(channel)) raw.set(fixture.target, channel, null)
        return true
      }
      await sources.choose(fixture.target, field, choice)
      return false
    })
  }

  function current(fixture: ManualFixtureState, channel: number) {
    const last = sent.get(fixturePlace(fixture.target) + '|' + channel)
    if (last && performance.now() - last.at < SENT_MS) return last.value
    return monitorFrames(show.status, show.connected).get(fixture.target.universe)?.values[fixture.target.address + channel - 2] ?? 0
  }
  async function slide(run: Run, place: string, moves: { channel: number; from: number | null; to: number }[], ms: number) {
    await run.lanes.get(place)
    if (run.signal.aborted) return
    let fixture = look(place)
    if (fixture.owner !== 'music' || !fixture.channelMix) {
      await ensure(run, place, 'manual')
      fixture = look(place)
    }
    const { target, owner } = fixture
    const over = owner === 'music'
    const lanes = moves.filter(m => m.channel <= (fixture.channelCaps?.length ?? 0)).map(m => {
      const cap = fixture.channelCaps?.[m.channel - 1] ?? 0
      const slot = place + '|' + m.channel
      if (over) run.overlays.set(slot, { target, channel: m.channel })
      return { channel: m.channel, slot, from: Math.min(cap, m.from ?? current(fixture, m.channel)), to: Math.min(cap, m.to), last: -1 }
    })
    if (!lanes.length) throw new BindFailure('missing')
    const start = performance.now()
    for (;;) {
      const now = performance.now()
      const part = ms > 0 ? Math.min(1, (now - start) / ms) : 1
      // Someone changed the mode meanwhile: the slide must not take it back.
      const state = control.fixtures.value.find(f => fixturePlace(f.target) === place)
      if (!state || state.owner !== owner || !show.status?.running) return
      for (const lane of lanes) {
        const value = Math.round(lane.from + (lane.to - lane.from) * part)
        if (value === lane.last) continue
        lane.last = value
        sent.set(lane.slot, { value, at: now })
        if (over) mix.set(target, lane.channel, value)
        else raw.set(target, lane.channel, value)
      }
      if (part >= 1) return
      await pause(TICK_MS, run.signal)
    }
  }

  async function setLook(run: Run, place: string, name: string) {
    const fixture = look(place)
    if (!name) return dropLook(place, fixture.target)
    if (!fixture.looks?.includes(name)) throw new BindFailure('missing')
    if (!await looks.set(fixture.target, name)) throw new BindFailure('failed')
    const back = heldLooks.get(place)?.back ?? new Map<number, RawValue>()
    heldLooks.set(place, { target: fixture.target, owner: run.overlays, back })
    if (fixture.owner !== 'manual-self') return
    // The look can only play where the show has the light.
    for (const channel of lightChannels(show, fixture)) {
      if (fixture.channelsFollow?.includes(channel)) continue
      back.set(channel, fixture.channelsHeld?.includes(channel) ? current(fixture, channel) : null)
      raw.set(fixture.target, channel, 'auto')
    }
  }
  async function dropLook(place: string, target: ManualTarget) {
    const held = heldLooks.get(place)
    heldLooks.delete(place)
    const done = await looks.set(target, null)
    const fixture = control.fixtures.value.find(f => fixturePlace(f.target) === place)
    if (held && fixture?.owner === 'manual-self') for (const [channel, value] of held.back) raw.set(fixture.target, channel, value)
    if (!done) throw new BindFailure('failed')
  }

  function inLane(run: Run, place: string, work: () => Promise<void>) {
    const before = run.lanes.get(place) ?? Promise.resolve()
    run.lanes.set(place, before.then(() => run.signal.aborted ? undefined : work()).catch(run.fail))
  }
  async function part(run: Run, step: BindItem & { kind: 'play' }) {
    const bind = find(step.bind)
    if (!bind) throw new BindFailure('missing')
    if (run.stack.includes(bind.id)) return // a bind cannot end up playing itself
    const stopped = step.part === 'off' ? stop(bind.id) : null
    if (stopped) await stopped
    else await play(bind, step.part, run)
  }

  async function steps(list: readonly BindItem[], run: Run) {
    for (const step of list) {
      if (run.signal.aborted) throw new Aborted()
      if (step.direct && run.nested) continue
      let task: Promise<void> | undefined
      // One fixture, or every present member of a group, side by side.
      const places = 'fixture' in step ? stepPlaces(step.fixture, step.kind !== 'mode')
        .filter(p => groupIdOf(step.fixture) === null || control.fixtures.value.some(f => fixturePlace(f.target) === p)) : []
      if ('fixture' in step && !places.length) { run.fail(new BindFailure('missing')); continue }
      const all = (work: (place: string) => Promise<void>) => Promise.all(places.map(work)).then(() => undefined)
      if (step.kind === 'mode') {
        for (const place of places) inLane(run, place, () => {
          const wanted = step.value === 'toggle' ? look(place).owner === 'music' ? 'manual' : 'auto' : step.value
          giveBack(run, place)
          return ensure(run, place, wanted)
        })
      } else if (step.kind === 'channel') {
        for (const place of places) inLane(run, place, () => setChannel(run, place, step.channel, step.value))
      } else if (step.kind === 'look') {
        for (const place of places) inLane(run, place, () => setLook(run, place, step.look))
      } else if (step.kind === 'wait') await pause(step.ms, run.signal)
      else if (step.kind === 'fader') {
        const to = step.velocity ? Math.round(step.to * run.velocity) : step.to
        task = all(place => slide(run, place, [{ channel: step.channel, from: step.from, to }], step.ms))
      } else if (step.kind === 'preset') {
        task = all(place => slide(run, place, step.values.map((to, i) => ({ channel: i + 1, from: null, to })), step.ms))
      } else task = part(run, step)
      if (!task) continue
      const safe = task.catch(run.fail)
      if ('together' in step && step.together) run.tasks.push(safe)
      else await safe
    }
  }
  async function play(bind: Bind, which: BindPart, run: Run) {
    await steps(bind[which], { ...run, nested: run.nested || run.stack.length > 0, stack: [...run.stack, bind.id] })
  }
  async function settle(run: Run) {
    await Promise.all([...run.tasks.splice(0), ...run.lanes.values()])
  }
  return { play, settle, release: (run: Pick<Run, 'overlays'>, keepLooks = false) => {
    for (const { target, channel } of run.overlays.values()) mix.set(target, channel, null)
    run.overlays.clear()
    if (keepLooks) return
    for (const [place, held] of heldLooks) {
      // Stop has dropped it already; then there is nobody to tell.
      if (held.owner === run.overlays) void dropLook(place, held.target).catch(() => {})
    }
  } }
}
export const aborted = (error: unknown) => error instanceof Aborted
