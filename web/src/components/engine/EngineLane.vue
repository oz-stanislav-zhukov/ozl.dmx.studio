<template>
  <div class="eos__lane" :class="'eos__lane--' + deck.id" :data-deck="deck.id" :aria-label="t('overview.deck', { n: deck.id })">
    <svg class="eos__wave" viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
      <g class="eos__grid">
        <line v-for="x in gridX" :key="x" :x1="x" :x2="x" y1="0" y2="100" />
      </g>
      <path v-if="paths" class="eos__wave-shape" :d="paths.outer" />
      <path v-for="(color, i) in paths?.colors" :key="i" class="eos__wave-band" :class="'eos__wave-band--' + i" :d="color" />
      <path v-if="paths?.inner" class="eos__wave-core" :d="paths.inner" />
      <g v-for="mark in marks" :key="mark.k" class="eos__beat-mark" :class="{ 'eos__beat-mark--down': mark.down }">
        <path :d="'M' + mark.x + ',0v' + (mark.down ? 16 : 5) + ' M' + mark.x + ',100v-' + (mark.down ? 16 : 5)" />
      </g>
      <line v-if="headX !== null" class="eos__playhead" :x1="headX" :x2="headX" y1="0" y2="100" />
    </svg>
    <span v-if="paths" class="eos__lane-hint" data-native-wave>{{ t(wholeOverview ? 'engine.nativeOverview' : 'engine.nativeWave') }}</span>
    <span v-else-if="!deck.live" class="eos__lane-hint">{{ t('overview.noTelemetry') }}</span>
    <span v-else-if="nativeWave" class="eos__lane-hint">{{ t('engine.nativeNoPosition') }}</span>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { EngineDeck } from '../../services/engineTelemetry'
import { shape, type Envelope } from '../../services/engineWave'

const { t } = useI18n()
const props = defineProps<{ deck: EngineDeck; nativeWave?: Envelope }>()
const gridX = Array.from({ length: 21 }, (_, i) => i * 50)
const span = 16
const wholeOverview = computed(() => props.nativeWave?.kind === 'native-overview')
const headX = computed(() => {
  const d = props.deck
  if (!d.live) return null
  if (!wholeOverview.value) return d.phase !== null || d.positionMs !== null ? 500 : null
  if (d.positionMs === null || !Number.isFinite(d.positionMs) || d.positionMs < 0) return null
  return Math.min(1000, 1000 * d.positionMs / 1000 / props.nativeWave!.duration)
})
const marks = computed(() => {
  if (wholeOverview.value) return [] // a full-track overview is not the zoomed beat grid
  const phase = props.deck.phase
  if (phase === null) return []
  const result: { k: number; x: number; down: boolean }[] = []
  for (let k = -span / 2; k <= span / 2 + 4; k++) {
    const x = 500 + (k - phase) * 1000 / span
    if (x >= 0 && x <= 1000) result.push({ k, x, down: k % 4 === 0 })
  }
  return result
})
const paths = computed(() => {
  const d = props.deck
  const env = props.nativeWave
  if (!env) return null
  if (wholeOverview.value) return shape(env, 0, env.duration)
  if (!d.live || d.positionMs === null || d.msPerBeat === null || d.msPerBeat <= 0) return null
  const time = d.positionMs / 1000, width = span * d.msPerBeat / 1000
  if (time < 0 || time > env.duration) return null
  return shape(env, time - width / 2, time + width / 2)
})
</script>
