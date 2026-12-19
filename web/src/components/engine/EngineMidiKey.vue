<template>
  <div
    class="key" :class="{ black, down: level > 0 }" :data-note="note" :data-bound="!!mark || undefined"
    :style="{ '--fill': mark?.fill || '#16ec97', '--glow': mark?.channels[0]?.color, '--level': level }"
  >
    <span class="key__light" />
    <Transition name="key-value">
      <span v-if="value !== null" class="key__value">{{ counted }}</span>
    </Transition>
    <span
      v-if="scenario" class="key__bind" :data-on="scenario.on || undefined" :data-toggle="scenario.toggle || undefined"
      :data-failed="scenario.failed || undefined"
    >
      <span class="key__bind-name">{{ scenario.name }}</span>
      <small v-if="mark!.scenarios.length > 1">+{{ mark!.scenarios.length - 1 }}</small>
    </span>
    <span class="key__marks">
      <template v-for="channel in mark?.channels.slice(0, shown)" :key="channel.slot">
        <UIIcon v-if="channel.icon" :name="channel.icon" :size="10" />
        <i v-else class="key__dot" :style="{ background: channel.color }" />
      </template>
      <small v-if="mark && mark.channels.length > shown">+{{ mark.channels.length - shown }}</small>
      <span v-if="!black || level > 0 && !mark">{{ noteName(note) }}</span>
    </span>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import UIIcon from '../../shared/ui/UIIcon.vue'
import { noteName } from '../../services/midiKeys'
import type { KeyMark } from './engineKeys'

const props = defineProps<{
  note: number; black: boolean; mark?: KeyMark
  level: number // how hard it is pressed, 0..1
  value: number | null // the byte sent to the fixture
}>()
const shown = computed(() => props.black ? 2 : 4)
// A running or failed scenario is what matters when several share the key.
const scenario = computed(() => props.mark?.scenarios.find(s => s.failed) ?? props.mark?.scenarios.find(s => s.on) ?? props.mark?.scenarios[0])

// The number runs up to its value and keeps it while fading away.
const COUNT_MS = 170
const counted = ref(0)
let frame = 0
watch(() => props.value, (next, before) => {
  if (next === null) return // a quick tap still counts up while it fades
  cancelAnimationFrame(frame)
  const from = before === null || before === undefined ? 0 : counted.value
  if (document.documentElement.dataset.uiMotion === 'reduced') {
    counted.value = next
    return
  }
  const start = performance.now()
  const step = () => {
    const part = Math.min(1, (performance.now() - start) / COUNT_MS)
    counted.value = Math.round(from + (next - from) * (1 - (1 - part) ** 3))
    if (part < 1) frame = requestAnimationFrame(step)
  }
  step()
}, { immediate: true })
onBeforeUnmount(() => cancelAnimationFrame(frame))
</script>

<style scoped lang="scss">
.key {
  position: absolute; inset-block: 0; overflow: hidden; cursor: pointer; user-select: none; touch-action: none;
  display: flex; flex-direction: column; align-items: center; justify-content: flex-end; gap: 3px;
  padding: 0 2px 6px; border: 1px solid #090b10; border-radius: 0 0 5px 5px;
  background: linear-gradient(#737e92, #c7d0dc 18%, #e0e5ed 94%, #98a4b6 95%);
  font-size: 10px; line-height: 12px; font-weight: 600; color: #3a485e;
  > :not(.key__light) { position: relative; }
}
.black {
  z-index: 1; height: 64%; padding-bottom: 9px; color: #d4dced;
  background: linear-gradient(#090b10, #1c202a 84%, #353b46 85%, #0a0c11);
  box-shadow: 0 3px 5px #0008;
}

// Light under the key: the colour of what it plays, as bright as the press.
.key__light {
  position: absolute; inset: 0; opacity: 0; background: var(--fill);
  mask-image: linear-gradient(#0006, #000 55%);
  transition: opacity .26s ease-out;
}
.down {
  color: #0b111b;
  .key__light { opacity: calc(.35 + var(--level) * .65); transition-duration: 0s; }
  box-shadow: inset 0 -3px #0005, 0 0 calc(6px + var(--level) * 12px) color-mix(in srgb, var(--glow, #16ec97) 60%, transparent);
}
.key:hover:not(.down) { filter: brightness(1.08); }
.black:hover:not(.down) { filter: brightness(1.35); }
.black.down { z-index: 2; color: #fff; }

.key__value {
  padding: 1px 6px; border-radius: 7px; background: #0a0d14d9; color: #fff;
  font-size: 12px; line-height: 15px; font-weight: 700; font-variant-numeric: tabular-nums;
}
.black .key__value { padding-inline: 4px; font-size: 11px; }
.key-value-enter-active { transition: opacity .12s ease-out, transform .16s ease-out; }
.key-value-leave-active { transition: opacity .26s ease-in, transform .26s ease-in; }
.key-value-enter-from { opacity: 0; transform: translateY(7px) scale(.85); }
.key-value-leave-to { opacity: 0; transform: translateY(-5px); }

.key__marks { display: flex; align-items: center; justify-content: center; gap: 3px; min-height: 12px; white-space: nowrap; small { font-size: 9px; } }
.key__dot { width: 8px; height: 8px; border-radius: 50%; box-shadow: inset 0 0 0 1px #0004, 0 1px 2px #0005; }
.down .key__dot { box-shadow: 0 0 0 1.5px #fff; }
.black:not(.down) .key__dot { box-shadow: 0 0 5px #0009; }

.key__bind {
  display: flex; align-items: center; justify-content: center; gap: 3px; max-width: 100%; padding: 1px 5px;
  border-radius: 6px; background: #101620d9; color: #cbd4e2; font-size: 9.5px; line-height: 13px;
  transition: background-color .2s ease, color .2s ease, box-shadow .2s ease;
  small { font-size: 8px; opacity: .75; }
  &[data-toggle]::before { content: ''; flex: none; width: 6px; height: 6px; border-radius: 50%; background: #5d6879; transition: background-color .2s ease, box-shadow .2s ease; }
  &[data-on] { color: #04170f; background: #16ec97; box-shadow: 0 0 9px #16ec9780; }
  &[data-on][data-toggle]::before { background: #04170f; }
  &[data-failed] { color: #fff; background: #d3364a; box-shadow: none; }
}
.key__bind-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.black .key__bind { padding-inline: 3px; background: #2b3343; font-size: 9px; &[data-on] { background: #16ec97; } &[data-failed] { background: #d3364a; } }

:root[data-ui-motion='reduced'] .key :is(.key__light, .key__value, .key__bind) { transition: none; }
@media (max-width: 600px) { .key { font-size: 9px; } .key__bind { font-size: 8px; } }
</style>
