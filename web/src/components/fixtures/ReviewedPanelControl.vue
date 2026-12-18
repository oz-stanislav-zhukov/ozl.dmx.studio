<template>
  <div class="reviewed-panel-control" :data-panel="axis">
    <template v-if="lane">
      <input
        class="ui-slider" type="range" step="1"
        :aria-label="axisLabel" :min="lane.min" :max="lane.max" :value="draft ?? actual ?? lane.value"
        :disabled="!editable || lane.mode !== 'manual'"
        @input="input" @change="commit" @pointercancel="cancel" @blur="cancel"
      />
      <button
        type="button" class="reviewed-panel-control__mode" :aria-label="axisLabel + ': ' + modeText"
        :disabled="!editable" @click="toggle"
      >{{ modeText }}</button>
    </template>
    <template v-else>
      <meter
        v-if="actual !== null" min="0" max="255" :value="actual" :aria-label="copy.readback + ': ' + axisLabel"
      />
      <span class="reviewed-panel-control__state" :title="copy.reason">{{ copy.locked }}</span>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { manualTargetKey, useFixtureManualControl } from '../../services/manualControl'
import type { PanelAxis } from '../../services/reviewedPanel'

const props = defineProps<{ axis: PanelAxis; targetKey: string; actual: number | null; canWrite: boolean }>()
const { locale } = useI18n()
const copy = computed(() => locale.value === 'ru'
  ? { locked: 'Нет карты позиции', reason: 'Нужна проверенная карта этой панели и отдельное разрешение на приборе. Это байт на выходе, не показание датчика.', readback: 'Байт DMX', hand: 'Ручной', music: 'Музыка' }
  : { locked: 'No position map', reason: 'Requires a verified map for this axis and local fixture opt-in. The byte shown is output, not a position sensor.', readback: 'DMX byte', hand: 'Manual', music: 'Music' })
const axisLabel = computed(() => props.axis === 'panelPan' ? 'Panel Pan' : 'Panel Tilt')
const controller = useFixtureManualControl()
const fixture = computed(() => controller?.fixtures.value.find(fx => manualTargetKey(fx.target) === props.targetKey))
const lane = computed(() => fixture.value?.reviewedPanels?.[props.axis])
const editable = computed(() => props.canWrite && fixture.value?.owner === 'manual-self' &&
  lane.value?.ready === true && props.actual === lane.value.value && !controller?.pending.get(props.targetKey))
const modeText = computed(() => lane.value?.mode === 'music' ? copy.value.music : copy.value.hand)
const draft = ref<number | null>(null)
let origin: number | null = null
const cancel = () => { draft.value = null; origin = null }
watch([() => props.targetKey, () => props.axis, () => props.actual, editable], cancel, { flush: 'sync' })

function input(event: Event) {
  if (!event.isTrusted || !editable.value || lane.value?.mode !== 'manual') return
  const n = (event.currentTarget as HTMLInputElement).valueAsNumber
  if (Number.isInteger(n) && n >= lane.value.min && n <= lane.value.max) {
    origin ??= props.actual
    draft.value = n
  }
}
function commit(event: Event) {
  const from = origin, to = draft.value
  cancel()
  if (event.isTrusted && editable.value && from !== null && to !== null && from === props.actual &&
      to !== from && fixture.value && lane.value?.mode === 'manual') {
    void controller?.run(fixture.value.target, 'update', undefined, false, { axis: props.axis, from, mode: 'manual', target: to })
  }
}
function toggle(event: Event) {
  if (!event.isTrusted || !editable.value || !fixture.value || !lane.value || props.actual === null) return
  cancel()
  const mode = lane.value.mode === 'manual' ? 'music' : 'manual'
  void controller?.run(fixture.value.target, 'update', undefined, false, { axis: props.axis, mode, from: props.actual })
}
</script>

<style scoped>
.reviewed-panel-control { grid-column: span 2; min-width: 0; display: flex; align-items: center; gap: .6rem; }
.reviewed-panel-control > input, .reviewed-panel-control > meter { width: 1px; min-width: 0; flex: 1; }
.reviewed-panel-control > meter { height: .6rem; opacity: .5; }
.reviewed-panel-control__state { font-size: .74rem; opacity: .76; }
.reviewed-panel-control__mode { font: inherit; color: inherit; background: transparent; border: 0; border-radius: .4rem; padding: .25rem .45rem; transition: background-color .2s; }
.reviewed-panel-control__mode:not(:disabled) { cursor: pointer; }
@media (hover: hover) and (pointer: fine) { .reviewed-panel-control__mode:not(:disabled):hover { background: #8883; transition-duration: 0s; } }
</style>
