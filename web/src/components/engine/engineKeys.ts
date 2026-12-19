import { computed, inject } from 'vue'
import { useI18n } from 'vue-i18n'
import { bindsKey } from '../../services/binds/useBinds'
import { useFixtureManualControl } from '../../services/manualControl'
import { midiKeysKey } from '../../services/midiKeys'
import { useShowStore } from '../../stores/show'
import { manualBanks, type StripTone } from '../fixtures/manualStrips'

// What every key of the MIDI keyboard is bound to: fader channels and scenarios.
export const toneColors: Record<StripTone, string> = {
  red: '#ff4d5e', green: '#35d07f', blue: '#4a8dff', white: '#ffffff', yellow: '#ffc93d',
}
const PLAIN = '#b79bff' // a channel without a colour of its own
const SCENARIO = '#ff9b54'

export interface KeyChannel { slot: string; color: string; icon: string; name: string }
export interface KeyScenario { id: string; name: string; toggle: boolean; on: boolean; failed: boolean }
export interface KeyMark { channels: KeyChannel[]; scenarios: KeyScenario[]; fill: string }

export function useEngineKeys() {
  const midi = inject(midiKeysKey, null)
  const binds = inject(bindsKey, null)
  const control = useFixtureManualControl()
  const show = useShowStore()
  const { locale } = useI18n()

  const marks = computed(() => {
    const out = new Map<number, KeyMark>()
    const at = (note: number) => {
      let mark = out.get(note)
      if (!mark) out.set(note, mark = { channels: [], scenarios: [], fill: '' })
      return mark
    }
    if (midi) {
      for (const bank of manualBanks(show.status, control?.fixtures.value ?? [], locale.value)) {
        for (const strip of bank.strips) {
          const slot = midi.id(bank.fixture, strip.channel)
          const note = midi.note(slot)
          if (note === undefined) continue
          at(note).channels.push({
            slot, color: strip.tone ? toneColors[strip.tone] : PLAIN,
            icon: strip.tone ? '' : strip.group === 0 ? 'arrows-move' : strip.group === 1 ? 'brightness-high' : 'sliders2-vertical',
            name: bank.fixture.name + ': ' + strip.name,
          })
        }
      }
    }
    for (const bind of binds?.binds ?? []) {
      if (bind.trigger?.kind !== 'midi') continue
      at(bind.trigger.note).scenarios.push({
        id: bind.id, name: bind.name, toggle: bind.mode === 'toggle',
        on: binds!.active.has(bind.id), failed: binds!.errors.has(bind.id),
      })
    }
    for (const mark of out.values()) {
      const colors = [...new Set(mark.channels.map(c => c.color))]
      mark.fill = colors.length > 1 ? 'linear-gradient(90deg, ' + colors.join(', ') + ')' : colors[0] ?? SCENARIO
    }
    return out
  })
  // The byte really sent to the fixture; null while nothing is played.
  function played(mark: KeyMark | undefined): number | null {
    let top: number | null = null
    for (const { slot } of mark?.channels ?? []) {
      const value = midi?.pressed.get(slot)
      if (value !== undefined) top = Math.max(top ?? 0, value)
    }
    return top
  }
  return { midi, marks, played }
}
