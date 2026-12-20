<template>
  <svg
    class="eos__deck-overview" :class="{ 'eos__deck-overview--seek': interactive && overview }"
    viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true"
    @pointerdown="down" @pointermove="move" @pointerup="up" @pointercancel="up"
  >
    <template v-if="overview">
      <path class="eos__wave-shape" :d="overview.outer" />
      <path v-for="(color, i) in overview.colors" :key="i" class="eos__wave-band" :class="'eos__wave-band--' + i" :d="color" />
      <rect v-if="headX !== null" class="eos__deck-overview-played" x="0" y="0" :width="headX" height="100" />
      <rect v-if="warning" class="eos__end-flash" width="1000" height="100" pointer-events="none" />
      <EngineMarks mini :items="points" :duration="wave?.duration" />
      <line v-if="headX !== null" class="eos__playhead" :x1="headX" :x2="headX" y1="0" y2="100" />
    </template>
  </svg>
</template>

<script setup lang="ts">
import EngineMarks from './EngineMarks.vue'
import type { DeckMark } from '../../services/engineMedia'
import { computed } from 'vue'
import { shape, type Envelope } from '../../services/engineWave'

// Whole-track overview under the deck info, like the Numark deck screen.
// Its place stays while the wave is not there yet, so the deck does not jump.
// Unlocked deck control: click or drag jumps there, like the deck screen.
const props = defineProps<{ points?: DeckMark[]; wave?: Envelope; positionMs: number | null; interactive?: boolean; warning?: boolean }>()
const emit = defineEmits<{ seek: [ms: number, done: boolean] }>()
const overview = computed(() => props.wave?.kind === 'native-overview' ? shape(props.wave, 0, props.wave.duration, 400) : null)
const headX = computed(() => {
  const env = props.wave, p = props.positionMs
  if (!env || p === null || !Number.isFinite(p) || p < 0) return null
  return Math.min(1000, p / env.duration) // ms / s = 1000 * fraction
})
let dragging = false
function msAt(e: PointerEvent): number {
  const r = (e.currentTarget as Element).getBoundingClientRect()
  const f = Math.min(1, Math.max(0, (e.clientX - r.left) / Math.max(1, r.width)))
  return f * (props.wave?.duration ?? 0) * 1000
}
function down(e: PointerEvent) {
  if (!props.interactive || !overview.value || e.button !== 0 || !props.wave) return
  dragging = true
  ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
  emit('seek', msAt(e), false)
}
function move(e: PointerEvent) { if (dragging) emit('seek', msAt(e), false) }
function up(e: PointerEvent) {
  if (!dragging) return
  dragging = false
  emit('seek', msAt(e), true)
}
</script>
