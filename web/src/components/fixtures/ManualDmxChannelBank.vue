<template>
  <div class="manual-channel-bank" :class="{ 'manual-channel-bank--audio': audioEnabled }">
    <div class="manual-channel-bank__labels" aria-hidden="true">
      <span>{{ copy.channels }}</span>
      <span>{{ copy.fader }}</span>
      <span>{{ copy.setpoint }}</span>
      <span>{{ copy.readback }}</span>
      <span v-if="audioEnabled" class="manual-channel-bank__source-label">{{ copy.source }}</span>
    </div>
    <div
      v-for="row in rows" :key="row.address" class="manual-channel-bank__row"
      :data-address="row.address" :data-parameter="row.field" :data-drive="row.deviceDrive ? 'fixture' : undefined"
    >
      <div class="manual-channel-bank__identity">
        <code>{{ formatAddress(row.address) }}</code>
        <label :for="row.range ? fieldID(row) : undefined" :title="optics[row.address] ? channelLabel(row) : row.label">
          {{ channelLabel(row) }}
        </label>
      </div>
      <ReviewedPanelControl
        v-if="row.panelAxis" :axis="row.panelAxis" :target-key="targetKey"
        :actual="row.actual" :can-write="canWrite"
      />
      <template v-else-if="row.range">
        <input
          :id="fieldID(row)" class="ui-slider manual-channel-bank__slider"
          type="range" :min="sliderMin(row)" :max="sliderMax(row)" step="1" :value="shown(row)"
          :disabled="!canMove(row)" :style="{ '--channel-level': sliderFill(row) }"
          :aria-label="accessible(row)" :aria-valuetext="String(shown(row))"
          :title="copy.limit(row.range.min, row.range.max)"
          @pointerdown="beginPointer(row, $event)" @pointerup="finishPointer(row, $event)"
          @lostpointercapture="cancelPointer($event)" @pointercancel="cancelPointer($event)"
          @keydown="beginKey(row, $event)" @keyup="finishKey(row, $event)"
          @input="readSlider(row, $event)"
          @blur="cancel(row)"
        />
        <span class="ui-input-field manual-channel-bank__setpoint-field">
          <input
            type="number" class="ui-input manual-channel-bank__setpoint"
            :min="row.range.min" :max="row.range.max" step="1" :value="typed(row)"
            :disabled="!canMove(row)" :aria-label="copy.setpoint + ': ' + accessible(row)"
            :title="copy.byteHint(row.range.min, row.range.max)"
            @input="readNumber(row, $event)" @keydown.enter.prevent="finishNumber(row, $event)"
            @keydown.esc.prevent="cancel(row, $event.target)" @blur="cancel(row, $event.target)"
          />
        </span>
      </template>
      <span
        v-else class="manual-channel-bank__locked"
        :data-optics-state="optics[row.address]?.state"
        :title="lockedChannel(row).hint"
      >
        <UIIcon name="lock" :size="13" />{{ lockedChannel(row).label }}
      </span>
      <output class="manual-channel-bank__actual" :aria-label="copy.readback + ' ' + formatAddress(row.address)">
        {{ row.actual ?? copy.noByte }}
      </output>
      <div v-if="audioEnabled && row.range && isManualAudioField(row.field) && (immediate || !row.field.startsWith('led'))" class="manual-channel-bank__source">
        <UISelect
          :model-value="shownSource(row.field)" :options="sourceOptions" :disabled="audioLocked || sending(row.field)"
          :aria-label="copy.source + ' · ' + accessible(row)"
          :data-testid="'manual-source-' + row.address"
          @update:model-value="setSource(row, $event)"
        />
        <small
          v-if="row.audio || shownSource(row.field) !== 'manual' || sending(row.field) || errors?.[row.field]" class="manual-channel-bank__source-state"
          :data-audio-phase="row.audio?.phase" :data-audio-source="row.audio?.source"
        >
          {{ sending(row.field) ? copy.sourceSaving : errors?.[row.field] ? copy.sourceFailed : shownSource(row.field) !== (row.audio?.source ?? 'manual')
            ? copy.audioDraft + ' · ' + copy.activeSource + ': ' + copy.audioSources[row.audio?.source ?? 'manual']
            : row.audio ? copy.audioPhase[row.audio.phase] : '' }}
        </small>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, shallowRef, useId, watch } from 'vue'
import ReviewedPanelControl from './ReviewedPanelControl.vue'
import UIIcon from '../../shared/ui/UIIcon.vue'
import UISelect from '../../shared/ui/UISelect.vue'
import { useManualStrings } from '../../i18n/manualFixtures'
import { useManualOpticsStrings } from '../../i18n/manualOptics'
import { formatAddress } from '../monitor/monitorData'
import { isManualAudioField, isManualAudioSource, manualAudioSources, legacyAudioSources, type ManualAudioField, type ManualSourceChoice } from '../../services/manualChannelAudio'
import { isManualDmxAxis, type ManualDmxField, type ManualDmxRow } from './manualDmxView'
import type { ManualDmxOpticalRows } from './manualDmxOptics'
import './ManualDmxChannelBank.scss'

const props = withDefaults(defineProps<{
  targetKey: string
  rows: readonly ManualDmxRow[]
  canWrite: boolean
  pending?: { field: ManualDmxField; value: number }
  audioEnabled?: boolean
  audioLocked?: boolean
  immediate?: boolean
  pendingSources?: Partial<Record<ManualAudioField, ManualSourceChoice>>
  errors?: Partial<Record<ManualAudioField, boolean>>
  sources?: Partial<Record<ManualAudioField, ManualSourceChoice>>
  optics?: ManualDmxOpticalRows
}>(), {
  optics: () => ({}),
})
const emit = defineEmits<{
  commit: [targetKey: string, field: ManualDmxField, value: number]
  source: [targetKey: string, field: ManualAudioField, source: ManualSourceChoice]
}>()
const copy = useManualStrings()
const opticsCopy = useManualOpticsStrings()
const uid = useId()
const fieldID = (row: ManualDmxRow) => uid + '-dmx-' + row.address
function channelLabel(row: ManualDmxRow) {
  const optics = props.optics[row.address]
  if (optics) return opticsCopy.value.names[optics.source]
  if (row.panelAxis) return row.panelAxis === 'panelPan' ? 'Panel Pan' : 'Panel Tilt'
  if (row.internalMotor) return row.internalMotor === 'rotation' ? copy.value.internalRotation : copy.value.internalSmoothness
  if (row.motorLabel === 1) return copy.value.spiderMotor1
  if (row.motorLabel === 2) return copy.value.spiderMotor2
  return row.field ? copy.value.fields[row.field] : row.label || copy.value.unknownChannel
}
function lockedChannel(row: ManualDmxRow) {
  if (row.internalMotor) return { label: copy.value.hardwareMode, hint: copy.value.hardwareModeHint }
  if (row.lock === 'device-mode') return { label: copy.value.protectedDeviceMode, hint: copy.value.protectedDeviceModeHint }
  const state = props.optics[row.address]?.state
  if (state && state !== 'protected') return opticsCopy.value.states[state]
  const label = copy.value.locks[row.lock ?? 'authority']
  return { label, hint: label }
}
const accessible = (row: ManualDmxRow) => formatAddress(row.address) + ' · ' + channelLabel(row)
const adjustmentKeys = new Set(['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp', 'Home', 'End', 'PageDown', 'PageUp'])
const sourceOptions = computed(() => (['manual', ...(props.immediate ? manualAudioSources : legacyAudioSources)] as const).map(value => ({
  value, label: copy.value.audioSources[value],
})))
const sending = (field: ManualAudioField) => props.pendingSources?.[field] !== undefined
const shownSource = (field: ManualAudioField) => props.pendingSources?.[field] ?? props.sources?.[field] ?? 'manual'
const canMove = (row: ManualDmxRow) => props.canWrite && !row.audio && !row.writeBlocked &&
  !(isManualAudioField(row.field) && sending(row.field))
function setSource(row: ManualDmxRow, choice: string) {
  if (props.audioEnabled && !props.audioLocked && row.range && isManualAudioField(row.field) &&
      !sending(row.field) && (props.immediate || !row.field.startsWith('led')) &&
      (choice === 'manual' || isManualAudioSource(choice) && (choice !== 'hit' || props.immediate))) {
    emit('source', props.targetKey, row.field, choice)
  }
}
type Gesture = { scope: string; address: number; mode: 'pointer' | 'keyboard' | 'number'; value: number; pointer?: number; text?: string }
const gesture = shallowRef<Gesture>()

watch([() => props.targetKey, () => props.canWrite], () => { gesture.value = undefined }, { flush: 'sync' })
watch(() => {
  const row = gesture.value && props.rows.find(candidate => candidate.address === gesture.value?.address)
  return !!row && (!!row.audio?.source || row.writeBlocked === true)
}, blocked => { if (blocked) gesture.value = undefined }, { flush: 'sync' })

function matches(row: ManualDmxRow, source = gesture.value) {
  return source?.scope === props.targetKey && source.address === row.address ? source : undefined
}
function actual(row: ManualDmxRow) { return row.actual ?? row.range?.value ?? 0 }
function shown(row: ManualDmxRow) {
  const edit = matches(row)
  if (edit && Number.isFinite(edit.value)) return edit.value
  if (props.pending && props.pending.field === row.field) return props.pending.value
  return actual(row)
}
function sliderMin(row: ManualDmxRow) { return isManualDmxAxis(row.field) ? row.range?.min ?? 0 : 0 }
function sliderMax(row: ManualDmxRow) { return isManualDmxAxis(row.field) ? row.range?.max ?? 255 : 255 }
function sliderFill(row: ManualDmxRow) {
  const min = sliderMin(row)
  return Math.min(100, Math.max(0, (shown(row) - min) / (sliderMax(row) - min) * 100)) + '%'
}
function typed(row: ManualDmxRow): string | number {
  return matches(row)?.text ?? shown(row)
}
function begin(row: ManualDmxRow, mode: Gesture['mode'], event: Event, pointer?: number) {
  if (!event.isTrusted || !canMove(row) || !row.range || !row.field) return
  const current = matches(row)
  if (!current || current.mode !== mode) {
    gesture.value = { scope: props.targetKey, address: row.address, mode, value: shown(row), pointer }
  }
}
function beginPointer(row: ManualDmxRow, event: PointerEvent) {
  if (!event.isPrimary || event.button !== 0) return
  begin(row, 'pointer', event, event.pointerId)
  if (matches(row)?.mode === 'pointer') {
    (event.currentTarget as HTMLInputElement).setPointerCapture(event.pointerId)
  }
}
function finishPointer(row: ManualDmxRow, event: PointerEvent) {
  const current = matches(row)
  if (event.isTrusted && current?.mode === 'pointer' && current.pointer === event.pointerId) commit(row, current)
}
function cancelPointer(event: PointerEvent) {
  if (gesture.value?.mode === 'pointer' && gesture.value.pointer === event.pointerId) gesture.value = undefined
}
function beginKey(row: ManualDmxRow, event: KeyboardEvent) {
  if (adjustmentKeys.has(event.key)) begin(row, 'keyboard', event)
}
function finishKey(row: ManualDmxRow, event: KeyboardEvent) {
  const current = matches(row)
  if (event.isTrusted && adjustmentKeys.has(event.key) && current?.mode === 'keyboard') commit(row, current)
}
function readSlider(row: ManualDmxRow, event: Event) {
  const current = matches(row)
  if (!event.isTrusted || !canMove(row) || !row.range || !current || current.mode === 'number') return
  const input = event.currentTarget as HTMLInputElement
  const value = Math.min(row.range.max, Math.max(row.range.min, input.valueAsNumber))
  if (!Number.isInteger(value)) return
  input.value = String(value)
  gesture.value = { ...current, value }
}
function readNumber(row: ManualDmxRow, event: Event) {
  begin(row, 'number', event)
  const current = matches(row)
  if (!event.isTrusted || !canMove(row) || current?.mode !== 'number') return
  const input = event.currentTarget as HTMLInputElement
  gesture.value = { ...current, value: input.valueAsNumber, text: input.value }
}
function finishNumber(row: ManualDmxRow, event: KeyboardEvent) {
  const current = matches(row)
  if (event.isTrusted && current?.mode === 'number') commit(row, current)
  if (event.currentTarget instanceof HTMLInputElement) event.currentTarget.value = String(shown(row))
}
function cancel(row: ManualDmxRow, input?: EventTarget | null) {
  if (matches(row)) gesture.value = undefined
  if (input instanceof HTMLInputElement) input.value = String(shown(row))
}
function commit(row: ManualDmxRow, current: Gesture) {
  gesture.value = undefined
  const liveRow = props.rows.find(item => item.address === row.address)
  if (!liveRow || !canMove(liveRow) || props.targetKey !== current.scope || !liveRow.range || !liveRow.field ||
      !Number.isInteger(current.value) || current.value < liveRow.range.min || current.value > liveRow.range.max ||
      current.value === liveRow.range.value) return
  emit('commit', current.scope, liveRow.field, current.value)
}
</script>
