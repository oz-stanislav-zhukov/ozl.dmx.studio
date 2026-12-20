<template>
  <div class="lhistory">
    <div class="lhistory__head">
      <h3>{{ t('overview.levelHistory') }}</h3>
      <span class="lhistory__note">{{ t('overview.historyNote') }}</span>
    </div>
    <div class="lhistory__body">
      <div class="lhistory__db" aria-hidden="true">
        <span>0</span>
        <span>-24</span>
        <span>-48</span>
        <span>-72</span>
      </div>
      <div class="lhistory__frame">
        <svg
          viewBox="0 0 240 56"
          preserveAspectRatio="none"
          role="img"
          :aria-label="t('overview.levelHistory')"
        >
          <line v-for="db in DB_LINES" :key="`h${db}`" class="lhistory__grid"
            x1="0" :x2="240" :y1="dbToY(db)" :y2="dbToY(db)" />
          <line v-for="x in TIME_TICKS" :key="`v${x}`" class="lhistory__grid"
            :x1="x" :x2="x" y1="0" y2="56" />
          <g v-if="trace" ref="track" class="lhistory__trace">
            <path class="lhistory__area" :d="trace.area" />
            <path :d="trace.line" fill="none" stroke="var(--color-accent)" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke" />
          </g>
        </svg>
        <div class="lhistory__axis" aria-hidden="true">
          <span v-for="tick in TIME_TICKS" :key="tick">{{ secondsAgo(tick) }}</span>
        </div>
        <p v-if="stale" class="lhistory__state lhistory__state--stale">{{ t('overview.historyStale') }}</p>
        <p v-else-if="samples.length < 2" class="lhistory__state">{{ t('overview.historyEmpty') }}</p>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { AudioStatus } from '../../services/types'

// Level history of REAL master mix levels. Rules:
// - fixed real time window: 24 seconds, fixed dBFS axis -72..0;
// - a sample is appended only when a NEW audio status reference arrives;
// - timestamp comes from performance.now(), sample count never defines the
//   viewport (no stretching);
// - an offline gap longer than GAP_MS breaks the trace: history is cleared
//   and a stale state is shown until fresh data returns.
const props = defineProps<{ audio: AudioStatus | null }>()
const { t } = useI18n()

const WINDOW_MS = 24000
const GAP_MS = 3000
// Drawn a little late, so the next reading is already there when it slides in.
const LAG_MS = 400
const KEEP_MS = WINDOW_MS + LAG_MS + 2000
const DB_MIN = -72
const PLOT_W = 240
const PLOT_H = 56
const DB_LINES = [0, -24, -48, -72]
const TIME_TICKS = [0, 60, 120, 180, 240]

interface Sample { t: number; db: number }

const samples = ref<Sample[]>([])
const stale = ref(false)
const track = ref<SVGGElement | null>(null)
let origin = performance.now()
let frame = 0
let lastRef: AudioStatus | null = null
let timer: ReturnType<typeof setInterval> | undefined

function dbToY(db: number): number {
  const clamped = Math.min(0, Math.max(DB_MIN, db))
  return ((-clamped) / -DB_MIN) * PLOT_H
}

function secondsAgo(x: number): string {
  const secs = Math.round(((PLOT_W - x) / PLOT_W) * (WINDOW_MS / 1000))
  return secs === 0 ? '0' : `-${secs}${t('overview.secondsUnit')}`
}

watch(() => props.audio, (audio) => {
  if (!audio || !audio.available || audio.state === 'stale') return
  if (audio === lastRef) return
  lastRef = audio
  const time = performance.now()
  const previous = samples.value[samples.value.length - 1]
  // Gap: break the trace, start clean with the fresh sample.
  if (previous && time - previous.t > GAP_MS) samples.value = []
  if (!samples.value.length) origin = time
  const db = Number.isFinite(audio.dbFS) ? audio.dbFS : DB_MIN
  samples.value = [
    ...samples.value,
    { t: time, db: Math.min(0, Math.max(DB_MIN, db)) },
  ].filter((s) => time - s.t <= KEEP_MS)
  stale.value = false
}, { immediate: true })

function tick() {
  const time = performance.now()
  const previous = samples.value[samples.value.length - 1]
  if (previous && time - previous.t > GAP_MS) {
    samples.value = []
    stale.value = true
    return
  }
  if (samples.value.length) {
    samples.value = samples.value.filter((s) => time - s.t <= KEEP_MS)
  }
}

function slide() {
  frame = requestAnimationFrame(slide)
  const x = PLOT_W - ((performance.now() - LAG_MS - origin) / WINDOW_MS) * PLOT_W
  track.value?.setAttribute('transform', `translate(${x.toFixed(3)} 0)`)
}
const rest = () => cancelAnimationFrame(frame)
const run = () => { rest(); slide() }
onMounted(() => { timer = setInterval(tick, 500); run() })
onActivated(run)
onDeactivated(rest)
onBeforeUnmount(() => { clearInterval(timer); rest() })

const trace = computed(() => {
  const points = samples.value.map(s => [((s.t - origin) / WINDOW_MS) * PLOT_W, dbToY(s.db)] as const)
  if (points.length < 2) return null
  const at = ([x, y]: readonly [number, number]) => `${x.toFixed(2)} ${y.toFixed(1)}`
  const first = points[0]!, last = points[points.length - 1]!
  // Rounded through the middles between readings.
  const line = `M${at(first)}` + points.slice(1).map((p, i) => {
    const before = points[i]!
    return `Q${at(before)} ${at([(before[0] + p[0]) / 2, (before[1] + p[1]) / 2])}`
  }).join('') + `L${at(last)}`
  return { line, area: `${line}L${last[0].toFixed(2)} ${PLOT_H}L${first[0].toFixed(2)} ${PLOT_H}Z` }
})
</script>