<template>
  <span
    class="eos-mixer-track"
    :class="'eos-mixer-track--' + variant"
    :data-mixer-track="variant"
    :data-mixer-available="position !== null"
    :data-mixer-disabled="disabled ? 'true' : undefined"
    :data-mixer-stale="stale && position !== null || undefined"
    :data-mixer-interactive="interactive || undefined"
    @pointerdown="down" @pointermove="move" @pointerup="up" @pointercancel="up"
    :title="label + ': ' + description"
    :role="percent === null ? 'img' : 'meter'"
    :aria-label="percent === null ? label + ': ' + description : label"
    :aria-valuemin="percent === null ? undefined : 0"
    :aria-valuemax="percent === null ? undefined : 100"
    :aria-valuenow="percent ?? undefined"
    :aria-valuetext="percent === null ? undefined : description"
  >
    <span class="eos-mixer-track__rail" aria-hidden="true">
      <span
        v-if="shown !== null"
        class="eos-mixer-track__indicator"
        :style="{ '--eos-mixer-position': shown * 100 + '%' }"
      />
    </span>
    <span
      v-if="interactive && physical != null && shown !== null && Math.abs(physical - shown) > .04"
      class="eos-mixer-track__physical" :style="{ '--eos-mixer-physical': physical * 100 + '%' }"
      :title="t('engine.physicalFader')" aria-hidden="true"
    />
  </span>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { useI18n } from 'vue-i18n'

const props = defineProps<{
  variant: 'channel' | 'crossfader'
  label: string
  position: number | null
  enabled?: boolean | null
  stale?: boolean
  // Studio deck control: drag sets the fader; physical = the console fader.
  interactive?: boolean
  physical?: number | null
}>()
const emit = defineEmits<{ set: [value: number] }>()

// While dragging (and briefly after, until Engine reports back) show the
// value under the mouse instead of the telemetry that lags behind.
const local = ref<number | null>(null)
let hold: ReturnType<typeof setTimeout> | undefined
const shown = computed(() => local.value ?? props.position)
function valueAt(e: PointerEvent): number {
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
  return Math.min(1, Math.max(0, (e.clientX - r.left) / Math.max(1, r.width)))
}
let dragging = false
function down(e: PointerEvent) {
  if (!props.interactive || e.button !== 0) return
  dragging = true
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  clearTimeout(hold)
  move(e)
}
function move(e: PointerEvent) {
  if (!dragging) return
  local.value = valueAt(e)
  emit('set', local.value)
}
function up() {
  if (!dragging) return
  dragging = false
  hold = setTimeout(() => { local.value = null }, 1500)
}
onBeforeUnmount(() => clearTimeout(hold))

const { t } = useI18n()
const percent = computed(() => shown.value === null ? null : Math.round(shown.value * 100))
const disabled = computed(() => props.variant === 'crossfader' && props.enabled === false)
const description = computed(() => {
  const value = percent.value === null
    ? t('engine.statUnavailable')
    : props.variant === 'crossfader'
      ? t('engine.crossfaderTravel', { percent: percent.value })
      : percent.value + '%'
  const mode = disabled.value ? value + ', ' + t('engine.crossfaderBypassed') : value
  return props.stale && percent.value !== null ? mode + ', ' + t('engine.lastSnapshot') : mode
})
</script>

<style src="./EngineMixer.scss" lang="scss"></style>
