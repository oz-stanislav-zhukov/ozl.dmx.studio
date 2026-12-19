<template>
  <section class="dmx-preview" data-dmx-preview aria-labelledby="local-preview-title">
    <header class="dmx-preview__top">
      <div>
        <h3 id="local-preview-title">{{ copy.title }}</h3>
        <p>{{ copy.info }}</p>
      </div>
      <div class="dmx-preview__mode" role="group" :aria-label="copy.mode">
        <UIButton type="button" variant="quiet" data-preview-mode="auto"
          :aria-pressed="auto" @click="setMode(true, $event)">
          {{ copy.auto }}
        </UIButton>
        <UIButton type="button" variant="quiet" data-preview-mode="manual"
          :aria-pressed="!auto" @click="setMode(false, $event)">
          {{ copy.manual }}
        </UIButton>
      </div>
    </header>
    <p v-if="anyAuto" class="dmx-preview__demo" role="status">{{ copy.demo }}</p>
    <div class="dmx-preview__rows">
      <div v-for="row in rows" :key="row.address" class="dmx-preview__row"
        :data-address="row.address" :data-preview-slot="row.address">
        <label :for="id + '-dmx-' + row.address" :title="row.label">
          <code>{{ formatAddress(row.address) }}</code>
          <span>{{ row.label }}</span>
        </label>
        <input :id="id + '-dmx-' + row.address" type="range" class="ui-slider"
          min="0" max="255" step="1" :value="valueAt(row)" :disabled="isAuto(row)"
          :aria-label="aria(row)" @input="setSlider(row, $event)" />
        <span class="ui-input-field dmx-preview__value">
          <input type="number" class="ui-input" min="0" max="255" step="1"
            inputmode="numeric" :value="editing.get(row.address) ?? valueAt(row)" :disabled="isAuto(row)" :aria-label="copy.value + ': ' + aria(row)"
            @input="editNumber(row, $event)" @keydown.enter.prevent="setNumber(row, $event)"
            @keydown.esc.prevent="restore(row, $event)" @blur="restore(row, $event)" />
        </span>
        <UIButton type="button" variant="quiet" class="dmx-preview__row-mode" data-preview-row-mode
          :aria-pressed="isAuto(row)" :title="copy.rowMode" :aria-label="copy.rowMode + ': ' + aria(row)"
          @click="toggleRow(row, $event)">
          {{ isAuto(row) ? copy.auto : copy.manual }}
        </UIButton>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onScopeDispose, ref, shallowRef, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import UIButton from '../../shared/ui/UIButton.vue'
import { formatAddress } from '../monitor/monitorData'
import { demoPreviewValue, type PreviewDmxRow } from './dmxPreview'
import './StoppedDmxPreview.scss'

// This component is mounted only for a positively known stopped patch. Never
// import action(), storage, a show store, or emit these values from this view.
const props = defineProps<{ rows: readonly PreviewDmxRow[] }>()
const id = useId()
const { locale } = useI18n()
const copy = computed(() => locale.value === 'ru' ? {
  title: 'Предпросмотр DMX', info: 'Только на экране. На приборы не отправляется и не сохраняется.',
  mode: 'Режим предпросмотра', auto: 'Авто', manual: 'Ручной',
  rowMode: 'Режим канала: Авто или Ручной, отдельно от остальных',
  demo: 'Демо под условный ритм · 120 BPM', value: 'Значение в предпросмотре',
} : {
  title: 'DMX preview', info: 'On screen only. Nothing is sent to fixtures or saved.',
  mode: 'Preview mode', auto: 'Auto', manual: 'Manual',
  rowMode: 'Channel mode: Auto or Manual, apart from the others',
  demo: 'Demo beat · 120 BPM', value: 'Preview value',
})
// Snapshot the frame once. Keep a separate manual draft while the demo plays.
const defaults = new Map(props.rows.map(row => [row.address, row.actual ?? 0]))
const edits = shallowRef<ReadonlyMap<number, number>>(new Map())
const editing = shallowRef<ReadonlyMap<number, string>>(new Map())
const auto = ref(false)
// Per-channel override of the mode buttons above (screen only, like the rest).
const rowAuto = shallowRef<ReadonlyMap<number, boolean>>(new Map())
const isAuto = (row: PreviewDmxRow) => rowAuto.value.get(row.address) ?? auto.value
const anyAuto = computed(() => props.rows.some(isAuto))
const beat = ref(0)
let timer: ReturnType<typeof setInterval> | undefined

function stopDemo() {
  if (timer !== undefined) clearInterval(timer)
  timer = undefined
}
onScopeDispose(stopDemo)
function syncDemo() {
  if (anyAuto.value && timer === undefined) {
    beat.value = 0
    timer = setInterval(() => { if (!document.hidden) beat.value += 1 }, 500)
  } else if (!anyAuto.value) {
    stopDemo()
  }
}
function setMode(enabled: boolean, event: Event) {
  if (!event.isTrusted || auto.value === enabled && rowAuto.value.size === 0) return
  editing.value = new Map()
  auto.value = enabled
  rowAuto.value = new Map()
  syncDemo()
}
function toggleRow(row: PreviewDmxRow, event: Event) {
  if (!event.isTrusted || !defaults.has(row.address)) return
  const next = new Map(rowAuto.value).set(row.address, !isAuto(row))
  editing.value = new Map()
  rowAuto.value = next
  syncDemo()
}
function valueAt(row: PreviewDmxRow) {
  return isAuto(row) ? demoPreviewValue(row, beat.value) : edits.value.get(row.address) ?? defaults.get(row.address) ?? 0
}
function aria(row: PreviewDmxRow) { return formatAddress(row.address) + ' ' + row.label }
function put(row: PreviewDmxRow, n: number) {
  if (isAuto(row) || !defaults.has(row.address) || !Number.isInteger(n) || n < 0 || n > 255) return
  edits.value = new Map(edits.value).set(row.address, n)
}
function setSlider(row: PreviewDmxRow, event: Event) {
  if (event.isTrusted && event.currentTarget instanceof HTMLInputElement) put(row, event.currentTarget.valueAsNumber)
}
function editNumber(row: PreviewDmxRow, event: Event) {
  if (event.isTrusted && !isAuto(row) && event.currentTarget instanceof HTMLInputElement) {
    editing.value = new Map(editing.value).set(row.address, event.currentTarget.value)
  }
}
function setNumber(row: PreviewDmxRow, event: Event) {
  if (!event.isTrusted || !(event.currentTarget instanceof HTMLInputElement)) return
  put(row, event.currentTarget.valueAsNumber)
  restore(row, event)
}
function restore(row: PreviewDmxRow, event: Event) {
  if (editing.value.has(row.address)) {
    const next = new Map(editing.value)
    next.delete(row.address)
    editing.value = next
  }
  if (event.currentTarget instanceof HTMLInputElement) event.currentTarget.value = String(valueAt(row))
}
</script>
