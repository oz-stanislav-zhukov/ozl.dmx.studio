<template>
  <div class="eos__lane" :class="'eos__lane--' + deck.id" :data-deck="deck.id" :aria-label="t('overview.deck', { n: deck.id })">
    <svg class="eos__wave" viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
      <g v-if="!marks.length" class="eos__grid">
        <line v-for="x in gridX" :key="x" :x1="x" :x2="x" y1="0" y2="100" />
      </g>
      <g v-for="mark in marks" :key="'l' + mark.k" class="eos__beat-line" :class="{ 'eos__beat-line--down': mark.down }">
        <line :x1="mark.x" :x2="mark.x" y1="0" y2="100" />
      </g>
      <path v-if="paths" class="eos__wave-shape" :d="paths.outer" />
      <path v-for="(color, i) in paths?.colors" :key="i" class="eos__wave-band" :class="'eos__wave-band--' + i" :d="color" />
      <path v-if="paths?.inner" class="eos__wave-core" :d="paths.inner" />
      <g v-for="mark in marks" :key="mark.k" class="eos__beat-mark" :class="{ 'eos__beat-mark--down': mark.down }">
        <path :d="'M' + mark.x + ',0v' + (mark.down ? 16 : 8) + ' M' + mark.x + ',100v-' + (mark.down ? 16 : 8)" />
      </g>
      <line v-if="headX !== null" class="eos__playhead" :x1="headX" :x2="headX" y1="0" y2="100" />
    </svg>
    <svg v-if="overview" class="eos__overview" viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
      <path class="eos__wave-shape" :d="overview.outer" />
      <path v-for="(color, i) in overview.colors" :key="i" class="eos__wave-band" :class="'eos__wave-band--' + i" :d="color" />
      <line v-if="overviewX !== null" class="eos__playhead" :x1="overviewX" :x2="overviewX" y1="0" y2="100" />
    </svg>
    <span v-if="paths" class="eos__lane-hint" data-native-wave>{{ t(zoomed ? 'engine.nativeWave' : 'engine.nativeOverview') }}</span>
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
// Scrolling lane around the playhead, like the deck: the wave moves under a
// fixed playhead with the beat grid (red bar downbeats, white beats).
const zoomed = computed(() => {
  const d = props.deck
  return d.live && d.positionMs !== null && Number.isFinite(d.positionMs) && d.msPerBeat !== null && d.msPerBeat > 0
})
const headX = computed(() => {
  const d = props.deck
  if (!d.live) return null
  if (zoomed.value || !wholeOverview.value) return d.phase !== null || d.positionMs !== null ? 500 : null
  return null
})
const marks = computed(() => {
  const phase = props.deck.phase
  if (phase === null || !props.deck.live) return []
  const result: { k: number; x: number; down: boolean }[] = []
  for (let k = -span / 2 - 4; k <= span / 2 + 4; k++) {
    const x = 500 + (k - phase) * 1000 / span
    if (x >= 0 && x <= 1000) result.push({ k, x, down: k % 4 === 0 })
  }
  return result
})
const paths = computed(() => {
  const d = props.deck
  const env = props.nativeWave
  if (!env) return null
  if (!zoomed.value) return wholeOverview.value ? shape(env, 0, env.duration) : null
  const time = d.positionMs! / 1000, width = span * d.msPerBeat! / 1000
  if (time < 0 || time > env.duration) return null
  return shape(env, time - width / 2, time + width / 2)
})
// Thin whole-track strip under the lane, like the deck's overview.
const overview = computed(() => {
  const env = props.nativeWave
  return env && wholeOverview.value && zoomed.value ? shape(env, 0, env.duration, 300) : null
})
const overviewX = computed(() => {
  const d = props.deck, env = props.nativeWave
  if (!env || d.positionMs === null || !Number.isFinite(d.positionMs) || d.positionMs < 0) return null
  return Math.min(1000, d.positionMs / 10 / env.duration)
})
</script>
