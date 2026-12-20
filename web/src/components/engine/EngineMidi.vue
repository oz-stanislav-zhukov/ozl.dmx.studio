<template>
  <section id="eos-midi" class="eos__mix keyboard" :aria-label="t('engine.keyboard')">
    <header>
      <strong>{{ t('engine.keyboard') }}</strong>
      <span class="port" :class="{ online: midi?.ready.value }">{{ midi?.ready.value ? midi.keyboard.value || 'MIDI' : t('engine.noMidi') }}</span>
      <span v-if="midi" class="octave">
        <button
          v-for="side in sides" :key="side.by" v-tippy="{ content: side.label, theme: 'ozl' }" type="button" :aria-label="side.label"
          :disabled="side.end" :style="{ order: side.by }" @click="midi.octave(side.by)"
        ><small v-if="side.hidden">{{ side.hidden }}</small><UIIcon :name="side.by < 0 ? 'chevron-left' : 'chevron-right'" :size="10" /></button>
        <span>{{ noteName(first) }}–{{ noteName(first + 24) }}</span>
      </span>
      <span class="chord">{{ chord }}</span>
      <slot />
    </header>
    <div class="keys" aria-hidden="true">
      <EngineMidiKey
        v-for="key in keys" :key="key.note" v-tippy="hint(key.note)" :note="key.note" :black="key.black" :mark="marks.get(key.note)"
        :level="level(key.note)" :value="played(marks.get(key.note))" :style="{ left: key.x + '%', width: key.width + '%' }"
        @pointerdown="(event: PointerEvent) => hold(event, key.note)" @pointerup="letGo" @pointercancel="letGo" @lostpointercapture="letGo"
      />
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onDeactivated, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { noteName } from '../../services/midiKeys'
import UIIcon from '../../shared/ui/UIIcon.vue'
import EngineMidiKey from './EngineMidiKey.vue'
import { useEngineKeys } from './engineKeys'

const { midi, marks, played } = useEngineKeys()
const { t } = useI18n()
onMounted(() => { void midi?.connect() })
const velocities = computed(() => {
  const values = new Map<number, number>()
  for (const { note, velocity } of midi?.notes.values() ?? []) {
    values.set(note, Math.max(values.get(note) ?? 0, velocity))
  }
  return values
})
// Sustain keeps a fader up after the key itself is released.
const level = (note: number) => Math.max((velocities.value.get(note) ?? 0) / 127, (played(marks.value.get(note)) ?? 0) / 255)
// The mouse plays too: the lower the click, the harder the key is hit.
let clicked: number | null = null
function hold(event: PointerEvent, note: number) {
  if (event.button !== 0) return
  letGo()
  const key = event.currentTarget as HTMLElement
  if (event.isTrusted) key.setPointerCapture(event.pointerId) // released even outside the key
  const box = key.getBoundingClientRect()
  clicked = note
  midi?.click(note, Math.round(127 * Math.min(1, Math.max(.2, (event.clientY - box.top) / box.height / .75))))
}
function letGo() {
  if (clicked === null) return
  midi?.click(clicked, 0)
  clicked = null
}
onBeforeUnmount(letGo)
onDeactivated(letGo)
function hint(note: number) {
  const mark = marks.value.get(note)
  if (!mark) return { content: '', onShow: () => false as const }
  const lines = [...mark.scenarios.map(s => s.name + (s.toggle ? ': ' + t(s.on ? 'engine.keyOn' : 'engine.keyOff') : '')), ...mark.channels.map(c => c.name)]
  return { content: noteName(note) + ' · ' + lines.join(', '), theme: 'ozl', onShow: () => undefined }
}
const chord = computed(() => [...velocities.value.keys()].sort((a,b) => a-b).map(noteName).join('  '))
const first = computed(() => midi?.firstNote.value ?? 48)
// Bound keys outside the window are counted next to the arrow that leads to them.
const sides = computed(() => ([-1, 1] as const).map(by => {
  const hidden = [...marks.value.keys()].filter(note => by < 0 ? note < first.value : note > first.value + 24).length
  const label = t(by < 0 ? 'engine.octaveDown' : 'engine.octaveUp') + (hidden ? '. ' + t('engine.octaveHidden', { n: hidden }) : '')
  return { by, hidden, label, end: by < 0 ? first.value <= 0 : first.value >= 96 }
}))
const keys = computed(() => {
  const black = (note: number) => [1, 3, 6, 8, 10].includes(note % 12)
  const notes = Array.from({ length: 25 }, (_, i) => first.value + i)
  const width = 100 / notes.filter(n => !black(n)).length
  let index = 0
  return notes.map(note => {
    const dark = black(note)
    const x = (dark ? index - .295 : index++) * width
    return { note, black: dark, x, width: width * (dark ? .59 : 1) }
  })
})
</script>

<style scoped lang="scss">
.keyboard { min-width: 0; color: #dce3ee; }
header { display: flex; align-items: center; gap: 14px; font-size: 12px; line-height: 16px; }
strong { white-space: nowrap; font-weight: 600; }
.port, .chord { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.port { color: #a1abba; }
.online::before { content: ''; display: inline-block; width: 6px; height: 6px; border-radius: 50%; margin-right: 6px; background: #00e480; vertical-align: 1px; }
.octave { display: inline-flex; align-items: center; gap: 4px; color: #a1abba; font-size: 11px; white-space: nowrap; font-variant-numeric: tabular-nums; }
.octave button {
  display: inline-flex; align-items: center; gap: 3px; height: 18px; padding: 0 5px; border: 0; border-radius: 5px;
  color: #a1abba; background: #ffffff0d; cursor: pointer; transition: background-color .2s ease, color .2s ease;
  small { color: #16ec97; font-size: 10px; font-weight: 600; }
  &:hover:not(:disabled) { color: #fff; background: #ffffff1f; transition-duration: 0s; }
  &:focus-visible { outline: 2px solid var(--color-focus); }
  &:disabled { opacity: .35; cursor: default; }
}
.chord { margin-left: auto; color: #55f6b0; font-weight: 600; word-spacing: 5px; }
.keys { position: relative; height: 96px; background: #06070a; border-radius: 4px; overflow: hidden; }
@media (max-width: 600px) { .keys { height: 80px; } }
</style>
