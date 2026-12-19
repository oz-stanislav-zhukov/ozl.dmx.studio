<template>
  <div
    class="fader" :data-tone="strip.tone" :data-lit="value > 0 || undefined" :data-address="strip.address"
    :style="{ '--level': value / 255 }"
  >
    <input
      class="fader__value" inputmode="numeric" maxlength="3" :value="typed ?? value" :disabled="disabled"
      :aria-label="strip.name + ': ' + copy.value" @focus="startTyping" @input="typed = field($event).value"
      @keydown.enter="field($event).blur()" @keydown.esc.stop="cancelTyping" @blur="finishTyping"
    >
    <div class="fader__slot">
      <span class="fader__track" aria-hidden="true"><span class="fader__fill" /></span>
      <input
        type="range" class="fader__range" min="0" max="255" step="1" :value="value" :disabled="disabled"
        aria-orientation="vertical" :aria-label="strip.name" :aria-valuetext="String(value)"
        @input="slide"
      >
    </div>
    <span v-tippy="{ content: strip.name, theme: 'ozl', placement: 'bottom' }" class="fader__label">{{ strip.label }}</span>
    <span class="fader__address">{{ strip.address }}</span>
    <button
      v-if="strip.field" v-tippy="{ content: sourceHint, theme: 'ozl', placement: 'bottom' }"
      type="button" class="fader__source" :data-on="source !== 'manual' || undefined" :disabled="disabled"
      :aria-label="strip.name + '. ' + sourceHint" aria-haspopup="menu" @click.stop="openMenu"
    ><UIIcon :name="sourceIcons[source]" :size="13" /></button>
    <UIContextMenu v-if="strip.field" ref="menu" :items="items" />
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import UIIcon from '../../shared/ui/UIIcon.vue'
import UIContextMenu from '../../shared/ui/UIContextMenu.vue'
import { useManualConsoleStrings } from '../../i18n/manualConsole'
import { manualAudioSources, type ManualSourceChoice } from '../../services/manualChannelAudio'
import type { ManualStrip } from './manualStrips'
import './ManualFader.scss'

const props = defineProps<{ strip: ManualStrip; value: number; source: ManualSourceChoice; disabled: boolean }>()
const emit = defineEmits<{ move: [value: number]; source: [choice: ManualSourceChoice] }>()
const copy = useManualConsoleStrings()
const sourceIcons: Record<ManualSourceChoice, string> = {
  manual: 'sliders2-vertical', level: 'volume-up', bass: 'speaker', mid: 'mic', high: 'music-note', hit: 'lightning-charge',
}
const sourceHint = computed(() => copy.value.source.replace('{value}', copy.value.sources[props.source]))
const field = (event: Event) => event.target as HTMLInputElement

function move(next: number): number {
  const v = Math.max(0, Math.min(props.strip.max, Math.round(next)))
  if (v !== props.value) emit('move', v)
  return v
}
function slide(event: Event) {
  const input = field(event)
  const v = move(Number(input.value))
  if (String(v) !== input.value) input.value = String(v)
}

const typed = ref<string | null>(null)
function startTyping(event: FocusEvent) {
  typed.value = String(props.value)
  const input = field(event)
  requestAnimationFrame(() => input.select())
}
function cancelTyping(event: KeyboardEvent) {
  typed.value = null
  field(event).blur()
}
function finishTyping() {
  const text = typed.value?.trim()
  typed.value = null
  if (text && /^\d{1,3}$/.test(text)) move(Number(text))
}

const menu = ref<InstanceType<typeof UIContextMenu> | null>(null)
const items = computed(() => (['manual', ...manualAudioSources] as const).map(id => ({
  label: copy.value.sources[id], icon: id === props.source ? 'check' : sourceIcons[id], action: () => emit('source', id),
})))
function openMenu(event: MouseEvent) {
  const box = (event.currentTarget as HTMLElement).getBoundingClientRect()
  menu.value?.show(box.left, box.bottom + 4)
}
</script>
