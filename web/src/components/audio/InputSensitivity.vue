<template>
  <div class="gain-control">
    <div class="field-row">
      <span class="field-row__label">{{ t('audio.gain') }}</span>
      <UISlider v-model="dbModel" :aria-label="t('audio.gain')" :min="-40" :max="18" :step="0.5" />
      <span class="field-row__value">{{ dbText }}</span>
    </div>
    <p v-if="!compact" class="gain-control__hint">{{ t('audio.gainHint') }}</p>
    <p v-if="saturated" class="gain-control__warn">
      <UIIcon name="warning" :size="12" />
      <span>{{ analysisScaleMessage ?? t('audio.gainSaturated') }}</span>
    </p>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import UISlider from '../../shared/ui/UISlider.vue'
import UIIcon from '../../shared/ui/UIIcon.vue'
import type { AudioStatus } from '../../services/types'

// Log-scale analysis gain control. The slider works in dB (-40..18) and
// converts to the linear draft.audioGain = 10^(dB/20), clamped to 0.01..8.
// It affects the ANALYSIS input only, never audible playback volume, and
// changes reach the helper only through the existing Apply button.
const props = defineProps<{
  compact?: boolean
  value: number
  audio?: AudioStatus | null
  analysisScaleMessage?: string
}>()
const emit = defineEmits<{ 'update:value': [value: number] }>()

const { t } = useI18n()

const GAIN_MIN = 0.01
const GAIN_MAX = 8
const DB_MIN = -40
const DB_MAX = 18

const linearGain = computed(() =>
  Math.min(GAIN_MAX, Math.max(GAIN_MIN, Number(props.value) || GAIN_MIN))
)

// Slider position in dB, rounded to the 0.5 dB step.
const dbModel = computed<number>({
  get: () => Math.round(20 * Math.log10(linearGain.value) * 2) / 2,
  set: (db) => {
    const clamped = Math.min(DB_MAX, Math.max(DB_MIN, Number.isFinite(db) ? db : DB_MIN))
    emit('update:value', Math.min(GAIN_MAX, Math.max(GAIN_MIN, Math.pow(10, clamped / 20))))
  },
})

const dbText = computed(() => {
  const db = dbModel.value
  return `${db >= 0 ? '+' : ''}${db.toFixed(1)} dB`
})

// Saturation warning: any real band at or above 98% of full scale.
const saturated = computed(() => {
  const a = props.audio
  if (!a || !a.available || a.state === 'stale') return false
  return ['level', 'bass', 'mid', 'high'].some(
    (key) => Number(a[key as keyof AudioStatus]) >= 0.98
  )
})
</script>
