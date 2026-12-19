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
    <span class="fader__address">{{ strip.address }}
      <button
        v-if="note !== undefined && !auto && source === 'manual'" v-tippy="{ content: returnHint, theme: 'ozl', placement: 'bottom' }"
        type="button" class="fader__return" :aria-pressed="returns" :disabled="locked" :aria-label="strip.name + '. ' + returnHint"
        @click="emit('returns', !returns)"
      ><UIIcon name="arrow-counterclockwise" :size="11" /></button>
    </span>
    <div class="fader__setup">
      <button
        v-if="strip.field" v-tippy="{ content: sourceHint, theme: 'ozl', placement: 'bottom' }"
        type="button" class="fader__tool" :class="{ 'fader__tool--auto': auto }"
        :data-on="auto || source !== 'manual' || undefined" :disabled="locked"
        :aria-label="strip.name + '. ' + sourceHint" aria-haspopup="menu" @click.stop="openMenu($event, menu)"
      ><template v-if="auto">A</template><UIIcon v-else :name="sourceIcons[source]" :size="13" /></button>
      <button
        v-else-if="auto !== undefined" v-tippy="{ content: auto ? copy.autoOn : copy.autoOff, theme: 'ozl', placement: 'bottom' }"
        type="button" class="fader__tool fader__tool--auto" :aria-pressed="auto" :data-on="auto || undefined" :disabled="locked"
        :aria-label="strip.name + '. ' + copy.auto" @click="emit('auto', !auto)"
      >A</button>
      <button
        v-if="keys" v-tippy="{ content: keyHint, theme: 'ozl', placement: 'bottom' }"
        type="button" class="fader__tool fader__tool--key" :data-on="note !== undefined || undefined" :data-wait="waiting || undefined"
        :disabled="disabled" :aria-label="strip.name + '. ' + keyHint" @click.stop="onKey"
      ><template v-if="note !== undefined && !waiting">{{ noteName(note) }}</template><UIIcon v-else name="music-note-list" :size="12" /></button>
    </div>
    <UIContextMenu v-if="strip.field" ref="menu" :items="items" />
    <UIContextMenu v-if="keys" ref="keyMenu" :items="keyItems" />
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import UIIcon from '../../shared/ui/UIIcon.vue'
import UIContextMenu from '../../shared/ui/UIContextMenu.vue'
import { useManualConsoleStrings } from '../../i18n/manualConsole'
import { manualAudioSources, type ManualSourceChoice } from '../../services/manualChannelAudio'
import { noteName } from '../../services/midiKeys'
import type { ManualStrip } from './manualStrips'
import './ManualFader.scss'

const props = withDefaults(defineProps<{
  strip: ManualStrip; value: number; source: ManualSourceChoice; disabled: boolean
  locked: boolean // settings under the fader belong to Manual
  auto?: boolean // undefined: the show cannot drive this channel
  keys: boolean; note?: number; waiting: boolean
  returns: boolean // a released key puts the fader back instead of dropping it to 0
}>(), { auto: undefined })
const emit = defineEmits<{ move: [value: number]; source: [choice: ManualSourceChoice]; auto: [on: boolean]; learn: []; unbind: []; returns: [on: boolean] }>()
const copy = useManualConsoleStrings()
const sourceIcons: Record<ManualSourceChoice, string> = {
  manual: 'sliders2-vertical', level: 'volume-up', bass: 'speaker', mid: 'mic', high: 'music-note', hit: 'lightning-charge',
}
const sourceHint = computed(() => props.auto ? copy.value.autoOn : copy.value.source.replace('{value}', copy.value.sources[props.source]))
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
const items = computed(() => [
  ...(props.auto === undefined ? [] : [{ label: copy.value.auto, icon: props.auto ? 'check' : 'stars', action: () => emit('auto', true) }]),
  ...(['manual', ...manualAudioSources] as const).map(id => ({
    label: copy.value.sources[id], icon: !props.auto && id === props.source ? 'check' : sourceIcons[id], action: () => emit('source', id),
  })),
])
const keyMenu = ref<InstanceType<typeof UIContextMenu> | null>(null)
const keyHint = computed(() => props.waiting ? copy.value.keyWait
  : props.note === undefined ? copy.value.key : copy.value.keyBound.replace('{note}', noteName(props.note)))
const returnHint = computed(() => props.returns ? copy.value.keyBack : copy.value.keyZero)
const keyItems = computed(() => [
  { label: copy.value.keyChange, icon: 'music-note-list', action: () => emit('learn') },
  { label: copy.value.keyDrop, icon: 'trash', action: () => emit('unbind') },
])
function onKey(event: MouseEvent) {
  if (props.note === undefined || props.waiting) emit('learn')
  else openMenu(event, keyMenu.value)
}
function openMenu(event: MouseEvent, menu: InstanceType<typeof UIContextMenu> | null) {
  const box = (event.currentTarget as HTMLElement).getBoundingClientRect()
  menu?.show(box.left, box.bottom + 4)
}
</script>
