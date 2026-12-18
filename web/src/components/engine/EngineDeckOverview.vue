<template>
  <svg v-if="overview" class="eos__deck-overview" viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
    <path class="eos__wave-shape" :d="overview.outer" />
    <path v-for="(color, i) in overview.colors" :key="i" class="eos__wave-band" :class="'eos__wave-band--' + i" :d="color" />
    <rect v-if="headX !== null" class="eos__deck-overview-played" x="0" y="0" :width="headX" height="100" />
    <line v-if="headX !== null" class="eos__playhead" :x1="headX" :x2="headX" y1="0" y2="100" />
  </svg>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { shape, type Envelope } from '../../services/engineWave'

// Whole-track overview under the deck info, like the Numark deck screen.
const props = defineProps<{ wave?: Envelope; positionMs: number | null }>()
const overview = computed(() => props.wave?.kind === 'native-overview' ? shape(props.wave, 0, props.wave.duration, 400) : null)
const headX = computed(() => {
  const env = props.wave, p = props.positionMs
  if (!env || p === null || !Number.isFinite(p) || p < 0) return null
  return Math.min(1000, p / env.duration) // ms / s = 1000 * fraction
})
</script>
