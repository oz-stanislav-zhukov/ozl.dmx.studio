<template>
  <span
    class="eos-mixer-track"
    :class="'eos-mixer-track--' + variant"
    :data-mixer-track="variant"
    :data-mixer-available="position !== null"
    :data-mixer-disabled="disabled ? 'true' : undefined"
    :data-mixer-stale="stale && position !== null || undefined"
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
        v-if="position !== null"
        class="eos-mixer-track__indicator"
        :style="{ '--eos-mixer-position': position * 100 + '%' }"
      />
    </span>
  </span>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

const props = defineProps<{
  variant: 'channel' | 'crossfader'
  label: string
  position: number | null
  enabled?: boolean | null
  stale?: boolean
}>()

const { t } = useI18n()
const percent = computed(() => props.position === null ? null : Math.round(props.position * 100))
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
