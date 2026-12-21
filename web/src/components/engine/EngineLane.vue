<template>
  <div class="eos__lane" :class="['eos__lane--' + deck.id, { 'eos__lane--scrub': interactive && zoomed }]"
    @pointerdown="down" @pointermove="move" @pointerup="up" @pointercancel="up" :data-deck="deck.id" :aria-label="t('overview.deck', { n: deck.id })">
    <svg class="eos__wave" viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
      <g v-if="!marks.length" class="eos__grid">
        <line v-for="x in gridX" :key="x" :x1="x" :x2="x" y1="0" y2="100" />
      </g>
      <path v-if="whole" class="eos__wave-shape" :d="whole.outer" />
      <path v-for="(color, i) in whole?.colors" :key="i" class="eos__wave-band" :class="'eos__wave-band--' + i" :d="color" />
      <EngineMarks v-if="whole" :items="points" :duration="nativeWave?.duration" />
      <line v-if="headX !== null" class="eos__playhead" :x1="headX" :x2="headX" y1="0" y2="100" />
    </svg>
    <!-- The moving part: drawn once, then only slid (see laneMotion). -->
    <div v-if="slides" class="eos__slide" aria-hidden="true">
      <svg ref="strip" :viewBox="'0 0 ' + width + ' 100'" :style="{ width: width / 10 + '%' }" preserveAspectRatio="none">
        <line v-for="mark in marks" :key="'l' + mark.k" class="eos__beat-line" :class="{ 'eos__beat-line--down': mark.down }" :x1="mark.x" :x2="mark.x" y1="0" y2="100" />
        <template v-if="tile">
          <path class="eos__wave-shape" :d="tile.paths.outer" />
          <path v-for="(color, i) in tile.paths.colors" :key="i" class="eos__wave-band" :class="'eos__wave-band--' + i" :d="color" />
          <path v-if="tile.paths.inner" class="eos__wave-core" :d="tile.paths.inner" />
        </template>
        <path v-for="mark in marks" :key="mark.k" class="eos__beat-mark" :class="{ 'eos__beat-mark--down': mark.down }"
          :d="'M' + mark.x + ',0v' + (mark.down ? 16 : 8) + ' M' + mark.x + ',100v-' + (mark.down ? 16 : 8)" />
        <EngineMarks :items="points" :tile="tile ?? bare" />
        <template v-for="mark in marks" :key="'n' + mark.k">
          <text v-if="mark.bar" class="eos__bar-number" x="-4" y="-4" :transform="'translate(' + mark.x + ' 100) ' + ink">{{ mark.bar }}</text>
        </template>
      </svg>
      <i class="eos__slide-head" />
    </div>
    <span v-if="whole || tile" class="eos__lane-hint" data-native-wave>
      {{ hint }}
      <button v-if="canCancel" type="button" class="eos__lane-cancel" :aria-label="t('engine.detail_cancel')" v-tippy="t('engine.detail_cancel')" @click.stop="cancelDetail(deck.id)" @pointerdown.stop><UIIcon name="x-lg" :size="10" /></button>
      <span v-if="percent !== null" class="eos__lane-progress" aria-hidden="true"><span :key="detailProgress?.phase" :style="{ width: percent + '%' }" /></span>
    </span>
    <span v-else-if="!deck.live" class="eos__lane-hint">{{ t('overview.noTelemetry') }}</span>
    <span v-else-if="nativeWave" class="eos__lane-hint">{{ t('engine.nativeNoPosition') }}</span>
  </div>
</template>

<script setup lang="ts">
import EngineMarks from './EngineMarks.vue'
import type { DeckMark } from '../../services/engineMedia'
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { EngineDeck } from '../../services/engineTelemetry'
import { shape, type Envelope } from '../../services/engineWave'
import { LaneMotion, laneTile, SPAN, tileFits, tileX, type Tile } from '../../services/laneMotion'
import { laneWaveMode } from '../../stores/laneWave'
import { cancelDetail, type DetailProgress } from '../../services/engineAssets'
import UIIcon from '../../shared/ui/UIIcon.vue'
import { barAt } from '../../services/engineBars'

const { t } = useI18n()
const props = defineProps<{
  deck: EngineDeck; points?: DeckMark[]; nativeWave?: Envelope; detailWave?: Envelope; detailProgress?: DetailProgress
  // Studio deck control: drag scrubs like the deck screen, a click jumps.
  interactive?: boolean; previewMs?: number | null
}>()
const emit = defineEmits<{ seek: [ms: number, done: boolean] }>()
const motion = new LaneMotion()
watch(() => props.deck, deck => motion.read(deck, performance.now()), { immediate: true, flush: 'sync' })
watch(() => props.points?.find(m => m.kind === 'active') ?? null, loop => { motion.loop = loop }, { immediate: true })
let drag: { x: number; ms: number; clicked: number; width: number; moved: boolean } | null = null
function laneMs(): number { return SPAN * (props.deck.msPerBeat ?? 0) * Math.min(1.6, Math.max(.4, 1 + (props.deck.pitch ?? 0) / 100)) }
function down(e: PointerEvent) {
  if (!props.interactive || !zoomed.value || e.button !== 0 || (props.previewMs ?? motion.ms) === null) return
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  const ms = (props.previewMs ?? motion.ms)!, width = Math.max(1, r.width)
  // A drag goes on from where the deck stands; only a plain click jumps to
  // the clicked point, which then comes under the playhead.
  drag = { x: e.clientX, ms, width, moved: false, clicked: Math.max(0, ms + ((e.clientX - r.left) / width - .5) * laneMs()) }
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
  emit('seek', drag.moved ? Math.max(0, drag.ms - (e.clientX - drag.x) / drag.width * laneMs()) : drag.clicked, true)
  drag = null
}
// Detailed mode: say where the PC is with the mp3 (download n%, analyze n%).
const canCancel = computed(() => !props.detailWave && ['queued', 'download', 'analyze'].includes(props.detailProgress?.phase ?? ''))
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
  if (slides.value) return null // it has its own, over the moving wave
  if (zoomed.value || !wholeOverview.value) return d.phase !== null || d.positionMs !== null ? 500 : null
  return null
})
const slides = computed(() => zoomed.value)
// No position: only the whole-track overview can be shown. No fresh deck data
// (link stalled): nothing, the deck card above still has the small overview.
const whole = computed(() => {
  const env = props.nativeWave
  return env && props.deck.live && !zoomed.value && wholeOverview.value ? shape(env, 0, env.duration) : null
})
const strip = ref<SVGSVGElement>()
const tile = shallowRef<Tile | null>(null)
const bare = shallowRef<Tile | null>(null) // the beat grid's place while there is no wave
const width = computed(() => (tile.value ?? bare.value)?.width ?? 1000)
const marks = shallowRef<{ k: number; x: number; down: boolean; bar: number | null }[]>([])
// Text in the stretched strip keeps its shape: one unit back to one pixel.
const ink = ref('scale(1 1)')
let sized: ResizeObserver | undefined
watch(strip, (svg, old) => {
  if (old) sized?.unobserve(old)
  if (!svg) return
  sized ??= new ResizeObserver(() => {
    const box = strip.value?.getBoundingClientRect()
    if (box?.width && box.height) ink.value = 'scale(' + width.value / box.width + ' ' + 100 / box.height + ')'
  })
  sized.observe(svg)
})
const blank: Envelope = { duration: 0, binsPerSecond: 1, peaks: new Float32Array(0) }
let drawn = { tile: null as Tile | null, at: NaN, bar: null as number | null }
let frame = 0
function draw() {
  frame = requestAnimationFrame(draw)
  const now = performance.now(), beat = props.deck.msPerBeat
  motion.step(now)
  if (!slides.value || motion.ms === null || !beat) return
  const ms = props.previewMs ?? motion.ms
  // Prefer the detailed wave decoded from the track; the coarse overview
  // stays as the fallback while it loads or when a file cannot be decoded.
  const env = props.detailWave ?? props.nativeWave
  // Like the console, the lane shows a stretch of real time: a faster pitch
  // brings more of the track in, a slower one less.
  const zoom = Math.min(1.6, Math.max(.4, 1 + (props.deck.pitch ?? 0) / 100)), span = beat * zoom
  const inside = env && ms >= 0 && ms / 1000 <= env.duration
  if (!inside) tile.value = null
  else if (!tileFits(tile.value, env, ms, span)) tile.value = laneTile(env, ms, span)
  if (!tile.value && !tileFits(bare.value, blank, ms, span)) bare.value = laneTile(blank, ms, span)
  const base = (tile.value ?? bare.value)!, x = tileX(base, ms)
  if (strip.value) strip.value.style.transform = 'translate3d(' + (500 - x) / base.width * 100 + '%,0,0)'
  const phase = motion.phase === null ? null : motion.phase + (ms - motion.ms) / beat
  placeMarks(base, x, phase, barAt(ms, phase === null ? null : ((phase % 4) + 4) % 4, beat), zoom)
}
// Beats belong to the strip and are placed again only when the grid moved.
function placeMarks(base: Tile, x: number, phase: number | null, current: number | null, zoom: number) {
  if (phase === null) { if (marks.value.length) { marks.value = []; drawn.at = NaN } return }
  const gap = 1000 / SPAN / zoom
  const bar = (((x - phase * gap) % (4 * gap)) + 4 * gap) % (4 * gap)
  const moved = Math.abs(((bar - drawn.at + 2 * gap) % (4 * gap) + 4 * gap) % (4 * gap) - 2 * gap)
  if (drawn.tile === base && moved < .4 && drawn.bar === current) return
  const here = x - ((((phase % 4) + 4) % 4) * gap) // the line of the bar playing now
  drawn = { tile: base, at: bar, bar: current }
  marks.value = Array.from({ length: Math.ceil(base.width / gap) + 1 }, (_, k) => {
    const at = bar + k * gap, n = k % 4 === 0 && current !== null ? current + Math.round((at - here) / (4 * gap)) : null
    return { k, x: +at.toFixed(2), down: k % 4 === 0, bar: n !== null && n >= 1 ? n : null }
  })
}
const rest = () => cancelAnimationFrame(frame)
onBeforeUnmount(() => sized?.disconnect())
const run = () => { rest(); draw() }
onMounted(run)
onActivated(run)
onDeactivated(rest)
onBeforeUnmount(rest)
</script>
