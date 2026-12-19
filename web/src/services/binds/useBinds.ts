import { onScopeDispose, reactive, ref, shallowReactive, watch, type InjectionKey } from 'vue'
import { openStack } from '../../shared/ui/modalStack'
import type { useShowStore } from '../../stores/show'
import type { FixtureManualControl } from '../manualControl'
import type { HeldLooks } from '../heldLooks'
import type { ManualEntry } from '../manualEntry'
import type { MidiKeys } from '../midiKeys'
import type { MixKeys } from '../mixKeys'
import type { RawFaders } from '../rawFaders'
import type { useScopedManualSource } from '../scopedManualSource'
import { copySteps, loadBinds, MAX_BINDS, newId, saveBinds, type Bind, type BindPart, type BindTrigger } from './model'
import { aborted, BindFailure, createRunner, pause, type BindError, type Run } from './runner'

type Parts = {
  show: ReturnType<typeof useShowStore>; control: FixtureManualControl; raw: RawFaders; mix: MixKeys
  sources: ReturnType<typeof useScopedManualSource>; looks: HeldLooks; entry: ManualEntry; midi: MidiKeys
}
const LOOP_GAP_MS = 50
const typing = (target: EventTarget | null) => target instanceof HTMLElement &&
  (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))

export function useBinds(parts: Parts) {
  const { show, midi } = parts
  const binds = reactive(loadBinds())
  const active = shallowReactive(new Set<string>())
  const errors = shallowReactive(new Map<string, BindError>())
  const learning = ref('')
  const runs = new Map<string, { abort: AbortController; done: Promise<void> }>()
  const overlays = new Map<string, Run['overlays']>()
  const heldKeys = new Set<string>()
  const find = (id: string) => binds.find(b => b.id === id)
  const runner = createRunner({ ...parts, find, stop: id => active.has(id) ? finish(id, true) : null })

  // One bind has one running scenario; a new one replaces it.
  function begin(bind: Bind, part: BindPart, velocity: number, nested = false): Promise<void> {
    runs.get(bind.id)?.abort.abort()
    errors.delete(bind.id)
    const abort = new AbortController()
    const own: Run['overlays'] = overlays.get(bind.id) ?? new Map()
    overlays.set(bind.id, own)
    const run: Run = { signal: abort.signal, velocity, nested, stack: [], lanes: new Map(), tasks: [], overlays: own,
      fail: error => {
        if (!aborted(error) && !abort.signal.aborted) errors.set(bind.id, error instanceof BindFailure ? error.reason : 'failed')
      } }
    const work = async () => {
      try {
        do {
          await runner.play(bind, part, run)
          await runner.settle(run)
          if (errors.has(bind.id)) break
          if (part === 'on' && bind.loop && bind.mode !== 'once') await pause(LOOP_GAP_MS, abort.signal)
        } while (part === 'on' && bind.loop && bind.mode !== 'once' && active.has(bind.id))
      } catch (error) { run.fail(error) }
      if (abort.signal.aborted) return
      runs.delete(bind.id)
      if (part === 'off' || bind.mode === 'once') {
        active.delete(bind.id)
        runner.release(run, part === 'on') // a look set once stays until another scenario changes it
      }
    }
    const done = work()
    if (!abort.signal.aborted) runs.set(bind.id, { abort, done })
    return done
  }
  function start(bind: Bind, velocity = 1) {
    active.add(bind.id)
    void begin(bind, 'on', velocity)
  }
  function finish(id: string, nested = false): Promise<void> {
    const bind = find(id)
    active.delete(id)
    return bind ? begin(bind, 'off', 1, nested) : Promise.resolve()
  }
  function halt(id: string) {
    runs.get(id)?.abort.abort()
    runs.delete(id)
    active.delete(id)
    const own = overlays.get(id)
    if (own) runner.release({ overlays: own })
    overlays.delete(id)
  }

  function press(id: string, velocity = 1) {
    const bind = find(id)
    if (!bind) return
    if (bind.mode === 'toggle' && active.has(id)) void finish(id)
    else start(bind, velocity)
  }
  function release(id: string) {
    if (find(id)?.mode === 'hold' && active.has(id)) void finish(id)
  }

  const same = (a: BindTrigger | null, b: BindTrigger) => a?.kind === 'midi' ? b.kind === 'midi' && a.note === b.note
    : a?.kind === 'key' && b.kind === 'key' && a.code === b.code
  const matching = (trigger: BindTrigger) => binds.filter(b => same(b.trigger, trigger))
  function taught(trigger: BindTrigger): boolean {
    const bind = find(learning.value)
    if (!bind) return false
    bind.trigger = trigger
    learning.value = ''
    return true
  }
  const unlisten = midi.listen({
    capture: note => taught({ kind: 'midi', note }),
    press: (note, velocity) => { for (const b of matching({ kind: 'midi', note })) press(b.id, velocity / 127) },
    release: note => { for (const b of matching({ kind: 'midi', note })) release(b.id) },
  })

  function onKeydown(event: KeyboardEvent) {
    if (learning.value) {
      event.preventDefault()
      event.stopImmediatePropagation()
      if (event.code === 'Escape') learning.value = ''
      else if (event.code && !event.repeat && !/^(Tab|Enter|NumpadEnter|Control|Shift|Alt|Meta|OS)/.test(event.code)) taught({ kind: 'key', code: event.code })
      return
    }
    if (event.ctrlKey || event.altKey || event.metaKey || openStack.length || typing(event.target)) return
    const hit = matching({ kind: 'key', code: event.code })
    if (!hit.length) return
    event.preventDefault()
    event.stopImmediatePropagation()
    if (event.repeat || heldKeys.has(event.code)) return
    heldKeys.add(event.code)
    for (const b of hit) press(b.id)
  }
  function letGo(code: string) {
    if (heldKeys.delete(code)) for (const b of matching({ kind: 'key', code })) release(b.id)
  }
  const onKeyup = (event: KeyboardEvent) => {
    if (heldKeys.has(event.code)) event.preventDefault()
    letGo(event.code)
  }
  const onBlur = () => { for (const code of [...heldKeys]) letGo(code) }
  window.addEventListener('keydown', onKeydown, true)
  window.addEventListener('keyup', onKeyup, true)
  window.addEventListener('blur', onBlur)

  const haltAll = () => { for (const id of new Set([...runs.keys(), ...active])) halt(id) }
  watch(() => show.status?.running, running => { if (!running) haltAll() })
  watch(binds, () => {
    saveBinds(binds)
    if (binds.some(b => b.trigger?.kind === 'midi')) void midi.connect()
  }, { deep: true })
  if (binds.some(b => b.trigger?.kind === 'midi')) void midi.connect()
  onScopeDispose(() => {
    unlisten()
    haltAll()
    window.removeEventListener('keydown', onKeydown, true)
    window.removeEventListener('keyup', onKeyup, true)
    window.removeEventListener('blur', onBlur)
  })

  return {
    binds, active, errors, learning, press, release,
    learn(id: string) {
      void midi.connect()
      midi.learning.value = ''
      learning.value = learning.value === id ? '' : id
    },
    add(name: string): Bind | null {
      if (binds.length >= MAX_BINDS) return null
      binds.push({ id: newId(), name, trigger: null, mode: 'toggle', loop: false, on: [], off: [] })
      return binds[binds.length - 1] ?? null
    },
    duplicate(id: string, name: string): Bind | null {
      const bind = find(id)
      if (!bind || binds.length >= MAX_BINDS) return null
      binds.splice(binds.indexOf(bind) + 1, 0, { ...bind, id: newId(), name, trigger: null, on: copySteps(bind.on), off: copySteps(bind.off) })
      return binds[binds.indexOf(bind) + 1] ?? null
    },
    update(id: string, patch: Partial<Omit<Bind, 'id'>>) {
      const bind = find(id)
      if (!bind) return
      if (patch.mode && patch.mode !== bind.mode) halt(id) // what is running belongs to the old mode
      Object.assign(bind, patch)
    },
    remove(id: string) {
      halt(id)
      errors.delete(id)
      const at = binds.findIndex(b => b.id === id)
      if (at >= 0) binds.splice(at, 1)
    },
  }
}
export type Binds = ReturnType<typeof useBinds>
export const bindsKey: InjectionKey<Binds> = Symbol('studio.binds')
