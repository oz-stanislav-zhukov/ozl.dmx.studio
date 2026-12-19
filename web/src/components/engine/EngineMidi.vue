<template>
  <section id="eos-midi" class="eos__mix keyboard" :aria-label="t('engine.keyboard')">
    <header>
      <strong>{{ t('engine.keyboard') }}</strong>
      <span class="port" :class="{ online: midi?.ready.value }">{{ midi?.ready.value ? midi.keyboard.value || 'MIDI' : t('engine.noMidi') }}</span>
      <span class="chord">{{ chord }}</span>
    </header>
    <div class="keys" aria-hidden="true">
      <div v-for="key in keys" :key="key.note" class="key" :class="{ black: key.black, down: key.velocity }"
        :style="{ left: key.x + '%', width: key.width + '%', '--velocity': key.velocity / 127 }">
        <span v-if="!key.black || key.velocity">{{ noteName(key.note) }}</span>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, inject, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { midiKeysKey, noteName } from '../../services/midiKeys'

const midi = inject(midiKeysKey, null)
const { t } = useI18n()
onMounted(() => { void midi?.connect() })
const velocities = computed(() => {
  const values = new Map<number, number>()
  for (const { note, velocity } of midi?.notes.values() ?? []) {
    values.set(note, Math.max(values.get(note) ?? 0, velocity))
  }
  return values
})
const chord = computed(() => [...velocities.value.keys()].sort((a,b) => a-b).map(noteName).join('  '))
const keys = computed(() => {
  const first = midi?.firstNote.value ?? 48
  const black = (note: number) => [1, 3, 6, 8, 10].includes(note % 12)
  const notes = Array.from({ length: 25 }, (_, i) => first + i)
  const width = 100 / notes.filter(n => !black(n)).length
  let index = 0
  return notes.map(note => {
    const dark = black(note)
    const x = (dark ? index - .295 : index++) * width
    return { note, black: dark, x, width: width * (dark ? .59 : 1), velocity: velocities.value.get(note) ?? 0 }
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
.chord { margin-left: auto; color: #55f6b0; font-weight: 600; word-spacing: 5px; }
.keys { position: relative; height: 90px; background: #06070a; border-radius: 4px; overflow: hidden; }
.key {
  position: absolute; inset-block: 0; display: grid; align-items: end; justify-items: center;
  border: 1px solid #090b10; border-radius: 0 0 4px 4px; padding-bottom: 6px;
  background: linear-gradient(#737e92, #c7d0dc 18%, #e0e5ed 94%, #98a4b6 95%);
  font-size: 10px; font-weight: 600; color: #3a485e;
}
.black {
  z-index: 1; height: 61%; color: #d4dced;
  background: linear-gradient(#090b10, #1c202a 84%, #353b46 85%, #0a0c11);
  box-shadow: 0 3px 5px #0008;
}
.down {
  color: #031c12; background: linear-gradient(#05875b, #16ec97 85%, #56ffbe);
  box-shadow: inset 0 -4px #008452, 0 0 12px #00ed9470;
  filter: brightness(calc(.8 + var(--velocity) * .4));
}
@media (max-width: 600px) { .keys { height: 76px; } .key { font-size: 9px; } .black span { display: none; } }
</style>
