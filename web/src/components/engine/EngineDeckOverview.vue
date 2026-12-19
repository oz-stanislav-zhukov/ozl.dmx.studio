<template>
  <svg
    v-if="overview" class="eos__deck-overview" :class="{ 'eos__deck-overview--seek': interactive }"
    viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true"
    @pointerdown="down" @pointermove="move" @pointerup="up" @pointercancel="up"
  >
    <path class="eos__wave-shape" :d="overview.outer" />
    <path v-for="(color, i) in overview.colors" :key="i" class="eos__wave-band" :class="'eos__wave-band--' + i" :d="color" />
    <rect v-if="headX !== null" class="eos__deck-overview-played" x="0" y="0" :width="headX" height="100" />
    <rect v-if="warning" ref="alert" class="eos__end-flash" width="1000" height="100" pointer-events="none" />
    <line v-if="headX !== null" class="eos__playhead" :x1="headX" :x2="headX" y1="0" y2="100" />
  </svg>
</template>

<script setup lang="ts">
import { computed, ref, watchPostEffect } from 'vue'
import { shape, type Envelope } from '../../services/engineWave'

// Whole-track overview under the deck info, like the Numark deck screen.
// Unlocked deck control: click or drag jumps there, like the deck screen.
const props = defineProps<{ wave?: Envelope; positionMs: number | null; interactive?: boolean; warning?: boolean; flash?: { period: number; phase: number } | null }>()
const alert = ref<SVGRectElement>()
// Match the 280 ms transitions on the native overview. Correct phase drift
// only when a fresh deck sample differs visibly from the running animation.
watchPostEffect(() => {
  const flash = props.flash
  const anim = alert.value?.getAnimations()[0]
  if (!anim?.effect) return
  const period = flash?.period ?? 1000
  const effect = anim.effect as KeyframeEffect
  if (effect.getTiming().duration !== period) {
    const ramp = Math.min(.5, 280 / period)
    effect.updateTiming({ duration: period })
    effect.setKeyframes([0, ramp, .5, .5 + ramp, 1].map((offset, i) => ({ offset, opacity: i === 1 || i === 2 ? .7 : 0 })))
  }
  if (!flash) return
  const delta = flash.phase - Number(anim.currentTime) % period
  if (Math.min(Math.abs(delta), period - Math.abs(delta)) > 80) anim.currentTime = flash.phase
})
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
  if (!props.interactive || e.button !== 0 || !props.wave) return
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
