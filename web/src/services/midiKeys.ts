import { computed, onScopeDispose, ref, shallowReactive, type InjectionKey } from 'vue'
import { monitorFrames } from '../components/monitor/monitorData'
import type { useShowStore } from '../stores/show'
import { manualTargetKey, type FixtureManualControl, type ManualTarget } from './manualControl'
import type { MixKeys } from './mixKeys'
import type { RawFaders, RawValue } from './rawFaders'

// Keys of a USB keyboard play faders: a press lifts the fader by how hard the
// key was hit, a release drops it to 0, or back to where it stood if the owner
// chose so. A channel led by the show or the sound goes back to it. Sustain holds.
// In Manual it plays the fader itself, in Auto it lies over the show, so a key
// never switches the mode.
const STORE = 'ozldmx.midiKeys'
const OCTAVE = 'ozldmx.midiOctave'
const RETURN = 'ozldmx.midiReturn'
const REST_MS = 2000
type Listener = { capture: (note: number) => boolean; press: (note: number, velocity: number) => void; release: (note: number) => void }
type Place = Omit<ManualTarget, 'patchRevision'>
type Slot = { target: ManualTarget; channel: number; max: number; followsSound: boolean; over: boolean }

const place = (t: Place) => t.universe + ':' + t.address + ':' + t.profile
const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
export const noteName = (note: number) => names[note % 12]! + (Math.floor(note / 12) - 1)

function load(): Map<string, number> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(STORE) ?? '{}')
    return new Map(Object.entries(raw ?? {}).filter((e): e is [string, number] =>
      /\|\d+$/.test(e[0]) && Number.isInteger(e[1]) && e[1] >= 0 && e[1] <= 127))
  } catch { return new Map() }
}

function loadReturning(): Set<string> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(RETURN) ?? '[]')
    return new Set(Array.isArray(raw) ? raw.filter((s): s is string => typeof s === 'string' && /\|\d+$/.test(s)) : [])
  } catch { return new Set() }
}

export function useMidiKeys(show: ReturnType<typeof useShowStore>, control: FixtureManualControl, raw: RawFaders, mix: MixKeys) {
  const keys = shallowReactive(load())
  const returning = shallowReactive(loadReturning())
  const pressed = shallowReactive(new Map<string, number>())
  const learning = ref('')
  const inputs = ref(0)
  // Monitor the physical keys before learning, bindings or sustain change the DMX event.
  const notes = shallowReactive(new Map<string, { note: number; velocity: number }>())
  const keyboard = ref('')
  // The octave buttons of a keyboard send nothing: the window follows the notes
  // that arrive, and the owner can move it by hand.
  const firstNote = ref(48)
  try {
    const saved = localStorage.getItem(OCTAVE)
    if (saved !== null && /^\d{1,3}$/.test(saved) && Number(saved) % 12 === 0 && Number(saved) <= 96) firstNote.value = Number(saved)
  } catch { /* default octave */ }
  function setFirst(note: number) {
    firstNote.value = Math.min(96, Math.max(0, note))
    try { localStorage.setItem(OCTAVE, String(firstNote.value)) } catch { /* lasts until restart */ }
  }
  function observe(event: MIDIMessageEvent, status: number, note: number, velocity: number) {
    const kind = status & 0xf0
    const port = event.currentTarget as MIDIInput | null
    const channel = (port?.id ?? '') + ':' + (status & 15) + ':'
    const id = channel + note
    if (kind === 0x90 && velocity > 0) {
      if (note < firstNote.value || note > firstNote.value + 24) {
        setFirst(Math.floor((note - (note < firstNote.value ? 0 : 13)) / 12) * 12)
      }
      notes.set(id, { note, velocity })
      if (port?.name) keyboard.value = port.name
    } else if (kind === 0x80 || kind === 0x90) notes.delete(id)
    else if (kind === 0xb0 && (note === 120 || note === 123)) {
      for (const key of notes.keys()) if (key.startsWith(channel)) notes.delete(key)
    }
  }
  const slots = new Map<string, Slot>()
  const rest = new Map<string, { value: RawValue; until: number }>()
  const down = new Set<number>()
  const listeners = new Set<Listener>()
  let held = new Set<number>() // released under the sustain button
  let sustain = false
  let access: MIDIAccess | undefined
  let asked = false
  let disposed = false

  const id = (target: Place, channel: number) => place(target) + '|' + channel
  const save = () => {
    try { localStorage.setItem(STORE, JSON.stringify(Object.fromEntries(keys))) } catch { /* lasts until restart */ }
  }

  function find(slot: string): Slot | null {
    const cut = slot.lastIndexOf('|')
    const fixture = control.fixtures.value.find(f => place(f.target) === slot.slice(0, cut))
    const channel = Number(slot.slice(cut + 1))
    const max = fixture?.channelCaps?.[channel - 1]
    const over = fixture?.owner === 'music' && fixture.channelMix === true
    if (!fixture || !over && fixture.owner !== 'manual-self' || max === undefined || !show.connected || !show.status?.running) return null
    const patch = show.status?.config.customProfiles?.[fixture.target.profile]?.channels?.[channel - 1]
    const bound = Object.entries(fixture.audio ?? {}).some(([field]) => field === patch?.source)
    return { target: fixture.target, channel, max, over, followsSound: bound && !fixture.channelsHeld?.includes(channel) }
  }

  function press(note: number, velocity: number) {
    for (const [slot, key] of keys) {
      if (key !== note) continue
      const found = find(slot)
      if (!found) continue
      const { target, channel, max } = found
      const wasDown = pressed.has(slot)
      const value = Math.max(1, Math.round(velocity / 127 * max))
      slots.set(slot, found)
      pressed.set(slot, value)
      if (found.over) {
        mix.set(target, channel, value)
        continue
      }
      if (!wasDown && !((rest.get(slot)?.until ?? 0) > performance.now())) {
        const state = control.fixtures.value.find(f => manualTargetKey(f.target) === manualTargetKey(target))
        const now = monitorFrames(show.status, show.connected).get(target.universe)?.values[target.address + channel - 2] ?? 0
        rest.set(slot, { value: state?.channelsFollow?.includes(channel) ? 'auto' : found.followsSound ? null : now, until: 0 })
      }
      raw.set(target, channel, value)
    }
  }
  function release(note: number) {
    for (const other of listeners) other.release(note)
    for (const [slot, key] of keys) if (key === note) letGo(slot)
  }
  function letGo(slot: string) {
    const found = slots.get(slot)
    if (!pressed.delete(slot) || !found) return
    slots.delete(slot)
    if (found.over) return mix.set(found.target, found.channel, null)
    const back = rest.get(slot)
    // The fixture went back to the show meanwhile: nothing left to restore.
    if (!back || find(slot)?.over !== false) return
    if (typeof back.value === 'number' && !returning.has(slot)) back.value = 0
    back.until = performance.now() + REST_MS // the status may still show the pressed value
    raw.set(found.target, found.channel, back.value, true)
  }
  function releaseAll() {
    for (const note of new Set([...down, ...held])) release(note)
    for (const slot of [...pressed.keys()]) letGo(slot)
    down.clear()
    held.clear()
    sustain = false
  }

  function noteOn(note: number, velocity: number) {
    if (learning.value) {
      keys.set(learning.value, note)
      learning.value = ''
      save()
      return
    }
    if ([...listeners].some(other => other.capture(note))) return
    down.add(note)
    held.delete(note)
    for (const other of listeners) other.press(note, velocity)
    press(note, velocity)
  }
  function noteOff(note: number) {
    if (!down.delete(note)) return
    if (sustain) held.add(note)
    else release(note)
  }
  // The keyboard on screen plays the same keys with the mouse.
  function click(note: number, velocity: number) {
    const id = 'screen:' + note
    if (velocity > 0) {
      notes.set(id, { note, velocity })
      noteOn(note, velocity)
    } else if (notes.delete(id)) noteOff(note)
  }

  function message(event: MIDIMessageEvent) {
    const [status = 0, a = 0, b = 0] = event.data ?? []
    observe(event, status, a, b)
    const kind = status & 0xf0
    if (kind === 0x90 && b > 0) noteOn(a, b)
    else if (kind === 0x80 || kind === 0x90) noteOff(a)
    else if (kind === 0xb0 && a === 64) {
      sustain = b >= 64
      if (sustain) return
      const notes = held
      held = new Set()
      for (const note of notes) release(note)
    }
  }
  function attach() {
    if (!access || disposed) return
    let count = 0
    let name = ''
    for (const input of access.inputs.values()) {
      if (input.state !== 'connected') continue
      count++
      if (!name || /LPK.?25/i.test(input.name ?? '')) name = input.name ?? ''
      input.onmidimessage = message
    }
    keyboard.value = name
    if (count < inputs.value) {
      notes.clear()
      releaseAll()
    }
    inputs.value = count
  }
  async function connect() {
    if (asked || !navigator.requestMIDIAccess) return
    asked = true
    try {
      access = await navigator.requestMIDIAccess()
      access.onstatechange = attach
      attach()
    } catch { asked = false }
  }
  if (keys.size) void connect()

  onScopeDispose(() => {
    disposed = true
    releaseAll()
    if (!access) return
    access.onstatechange = null
    for (const input of access.inputs.values()) input.onmidimessage = null
  })

  return {
    listen(other: Listener) {
      listeners.add(other)
      return () => { listeners.delete(other) }
    },
    click,
    octave(by: -1 | 1) { setFirst(firstNote.value + by * 12) },
    notes, keyboard, firstNote, connect, pressed, learning, ready: computed(() => inputs.value > 0), id,
    note: (slot: string) => keys.get(slot),
    returns: (slot: string) => returning.has(slot),
    setReturn(slot: string, on: boolean) {
      on ? returning.add(slot) : returning.delete(slot)
      try { localStorage.setItem(RETURN, JSON.stringify([...returning])) } catch { /* lasts until restart */ }
    },
    learn(slot: string) { learning.value = learning.value === slot ? '' : slot },
    unbind(slot: string) {
      letGo(slot)
      keys.delete(slot)
      save()
    },
    // A hand on the fader outranks what the key was going to restore.
    forget(slot: string) {
      rest.delete(slot)
      slots.delete(slot)
      pressed.delete(slot)
    },
  }
}
export type MidiKeys = ReturnType<typeof useMidiKeys>
export const midiKeysKey: InjectionKey<MidiKeys> = Symbol('studio.midiKeys')
