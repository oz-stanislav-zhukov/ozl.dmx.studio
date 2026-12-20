<template>
  <div class="eos__lane" :class="['eos__lane--' + deck.id, { 'eos__lane--scrub': interactive && zoomed }]"
    @pointerdown="down" @pointermove="move" @pointerup="up" @pointercancel="up" :data-deck="deck.id" :aria-label="t('overview.deck', { n: deck.id })">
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
    <span v-if="paths" class="eos__lane-hint" data-native-wave>
      {{ hint }}
      <span v-if="percent !== null" class="eos__lane-progress" aria-hidden="true"><span :key="detailProgress?.phase" :style="{ width: percent + '%' }" /></span>
    </span>
    <span v-else-if="!deck.live" class="eos__lane-hint">{{ t('overview.noTelemetry') }}</span>
    <span v-else-if="nativeWave" class="eos__lane-hint">{{ t('engine.nativeNoPosition') }}</span>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { EngineDeck } from '../../services/engineTelemetry'
import { shape, type Envelope } from '../../services/engineWave'
import { laneWaveMode } from '../../stores/laneWave'
import type { DetailProgress } from '../../services/engineAssets'

const { t } = useI18n()
const props = defineProps<{
  deck: EngineDeck; nativeWave?: Envelope; detailWave?: Envelope; detailProgress?: DetailProgress
  // Studio deck control: drag scrubs like the deck screen, a click jumps.
  interactive?: boolean; previewMs?: number | null
}>()
const emit = defineEmits<{ seek: [ms: number, done: boolean] }>()
// Position drawn: the scrub target while dragging, else the deck's.
const pos = computed(() => props.previewMs ?? props.deck.positionMs)
const phase = computed(() => {
  const d = props.deck
  if (d.phase === null || props.previewMs == null || d.positionMs === null || !d.msPerBeat) return d.phase
  return d.phase + (props.previewMs - d.positionMs) / d.msPerBeat
})
let drag: { x: number; ms: number; width: number; moved: boolean } | null = null
function laneMs(): number { return span * (props.deck.msPerBeat ?? 0) }
function down(e: PointerEvent) {
  if (!props.interactive || !zoomed.value || e.button !== 0 || pos.value === null) return
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  drag = { x: e.clientX, ms: pos.value, width: Math.max(1, r.width), moved: false }
  // A click jumps to the clicked point; it centres under the playhead.
  const clicked = drag.ms + ((e.clientX - r.left) / drag.width - .5) * laneMs()
  drag.ms = Math.max(0, clicked)
}
function move(e: PointerEvent) {
  if (!drag) return
  const dx = e.clientX - drag.x
  if (!drag.moved && Math.abs(dx) < 4) return
  drag.moved = true
  // Dragging the wave like a record: left moves forward.
  emit('seek', Math.max(0, drag.ms - dx / drag.width * laneMs()), false)
}
function up(e: PointerEvent) {
  if (!drag) return
  const dx = drag.moved ? e.clientX - drag.x : 0
  emit('seek', Math.max(0, drag.ms - dx / drag.width * laneMs()), true)
  drag = null
}
// Detailed mode: say where the PC is with the mp3 (download n%, analyze n%).
const hint = computed(() => {
  if (!zoomed.value) return t('engine.nativeOverview')
  if (props.detailWave) return t(laneWaveMode.value === 'numark' ? 'engine.nativeWave' : 'engine.detailWave')
  const p = props.detailProgress
  if (p) return t('engine.detail_' + p.phase, { n: p.percent })
  return t('engine.nativeWave')
})
const percent = computed(() => {
  const p = props.detailProgress
  return zoomed.value && !props.detailWave && p && (p.phase === 'download' || p.phase === 'analyze') ? p.percent : null
})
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
  const p = phase.value
  if (p === null || !props.deck.live) return []
  const result: { k: number; x: number; down: boolean }[] = []
  const base = Math.floor(p / 4) * 4 // scrub preview can be many bars away
  for (let k = base - span / 2 - 4; k <= base + span / 2 + 4; k++) {
    const x = 500 + (k - p) * 1000 / span
    if (x >= 0 && x <= 1000) result.push({ k, x, down: ((k % 4) + 4) % 4 === 0 })
  }
  return result
})
const paths = computed(() => {
  const d = props.deck
  const env = props.nativeWave
  // No fresh deck data (link stalled, e.g. while the console analyses a
  // track): show nothing rather than blowing the whole-track overview up to
  // lane size; the deck card above still has the small overview.
  if (!env || !d.live) return null
  if (!zoomed.value) return wholeOverview.value ? shape(env, 0, env.duration) : null
  const time = pos.value! / 1000, width = span * d.msPerBeat! / 1000
  // Prefer the detailed wave decoded from the track; the coarse overview
  // stays as the fallback while it loads or when a file cannot be decoded.
  const lane = props.detailWave ?? env
  if (time < 0 || time > lane.duration) return null
  return shape(lane, time - width / 2, time + width / 2, 500)
})
</script>
