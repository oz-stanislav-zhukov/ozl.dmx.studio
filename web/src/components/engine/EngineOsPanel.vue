<template>
  <div class="eos">
    <section class="eos__decks">
      <div v-for="deck in decks" :key="deck.deck" class="eos__deck" :class="'eos__deck--' + deck.deck">
        <div class="eos__deck-head">
          <span class="eos__deck-dot" />
          <span class="eos__deck-name">Deck {{ deck.deck }}</span>
          <span class="eos__deck-state">{{ deck.playing ? 'Playing' : 'Paused' }}</span>
        </div>
        <div class="eos__deck-title">No Track Loaded</div>
        <div class="eos__deck-meta">
          <span class="eos__meta-time">{{ fmtTime(deck.positionMs) }}</span>
          <span class="eos__meta-bpm">{{ fmtBpm(deck) }}</span>
          <span class="eos__meta-key">--</span>
          <span class="eos__meta-pitch">{{ fmtPitch(deck) }}</span>
          <span class="eos__meta-beat" :title="t('engine.beat')">
            <span v-for="n in 4" :key="n" class="eos__beat-tick" :class="{ 'eos__beat-tick--on': beatTick(deck) === n }" />
          </span>
          <span class="eos__meta-slip">SLIP</span>
        </div>
      </div>
    </section>

    <section class="eos__waves">
      <div v-for="deck in decks" :key="deck.deck" class="eos__lane" :class="'eos__lane--' + deck.deck">
        <svg class="eos__wave" viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
          <g class="eos__grid">
            <line v-for="x in gridX" :key="'g' + x" :x1="x" :x2="x" y1="0" y2="100" />
          </g>
          <g class="eos__bars">
            <text v-for="b in barLabels" :key="'b' + b.x" :x="b.x" y="14">{{ b.label }}</text>
          </g>
          <path class="eos__wave-shape" :d="wavePath(deck.deck)" />
          <line class="eos__playhead" :x1="playheadX" :x2="playheadX" y1="0" y2="100" />
          <line class="eos__cue" :x1="cueX" :x2="cueX" y1="0" y2="100" />
        </svg>
      </div>
    </section>

    <section v-if="bottomPanel === 'fx'" class="eos__fx">
      <div class="eos__fx-group">
        <span class="eos__fx-label">EFFECT</span>
        <span class="eos__fx-value">FLEX GATE</span>
        <span class="eos__fx-btn">-</span>
        <span class="eos__fx-btn">+</span>
      </div>
      <div class="eos__fx-group">
        <span class="eos__fx-label">BEATS</span>
        <span class="eos__fx-value">1/2</span>
        <span class="eos__fx-btn">-</span>
        <span class="eos__fx-btn">+</span>
      </div>
      <div class="eos__fx-group">
        <span class="eos__fx-label">PATTERN</span>
        <span class="eos__fx-value">Straight</span>
        <span class="eos__fx-btn">-</span>
        <span class="eos__fx-btn">+</span>
      </div>
      <div class="eos__fx-group eos__fx-group--amount">
        <span class="eos__fx-label">AMOUNT</span>
        <span class="eos__fx-slider"><span class="eos__fx-knob" style="left: 62%" /></span>
      </div>
    </section>

    <section v-if="bottomPanel === 'mix'" class="eos__mix">
      <div class="eos__mix-head">
        <span class="eos__mix-title">{{ t('engine.masterMix') }}</span>
      </div>
      <div v-if="audio" class="eos__mix-bars">
        <div v-for="row in mixRows" :key="row.key" class="eos__mix-row">
          <span class="eos__mix-label">{{ t(row.label) }}</span>
          <span
            class="eos__mix-track"
            role="meter"
            :aria-label="t(row.label)"
            :aria-valuemin="0"
            :aria-valuemax="100"
            :aria-valuenow="Math.round(pct(row) * 100)"
          >
            <span
              class="eos__mix-fill"
              :class="{ 'eos__mix-fill--hit': row.hit }"
              :style="{ width: (pct(row) * 100).toFixed(1) + '%' }"
            />
          </span>
          <span class="eos__mix-value">{{ val(row) }}</span>
        </div>
      </div>
      <div v-else class="eos__mix-empty">{{ t('audio.unavailable') }}</div>
    </section>

    <aside class="eos__status">
      <button
        type="button"
        class="eos__status-btn"
        :class="{ 'eos__status-btn--on': bottomPanel === 'fx' }"
        :aria-label="t('engine.effects')"
        :aria-pressed="bottomPanel === 'fx'"
        v-tippy="{ content: t('engine.effects'), theme: 'ozl', placement: 'left' }"
        v-ui-interaction
        @click="bottomPanel = bottomPanel === 'fx' ? 'none' : 'fx'"
      >
        <UIIcon name="sliders" :size="14" />
      </button>
      <button
        type="button"
        class="eos__status-btn"
        :class="{ 'eos__status-btn--on': bottomPanel === 'mix' }"
        :aria-label="t('engine.masterMix')"
        :aria-pressed="bottomPanel === 'mix'"
        v-tippy="{ content: t('engine.masterMix'), theme: 'ozl', placement: 'left' }"
        v-ui-interaction
        @click="bottomPanel = bottomPanel === 'mix' ? 'none' : 'mix'"
      >
        <UIIcon name="activity" :size="14" />
      </button>
      <div class="eos__status-spacer" />
      <div class="eos__status-item"><UIIcon name="battery-full" :size="14" /><span>100%</span></div>
      <div class="eos__status-item eos__status-clock">{{ clock }}</div>
    </aside>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useShowStore } from '../../stores/show'
import type { DeckStatus } from '../../services/types'
import UIIcon from '../../shared/ui/UIIcon.vue'

const show = useShowStore()
const { t } = useI18n()
const audio = computed(() => show.audioView)

// Bottom panel toggle: effects rack, master mix, or nothing.
const bottomPanel = ref<'none' | 'fx' | 'mix'>('mix')

// Engine OS style master mix: continuous progress bars, real helper values.
type MixRow = { key: 'level' | 'bass' | 'mid' | 'high' | 'hit'; label: string; hit?: boolean }
const mixRows: MixRow[] = [
  { key: 'level', label: 'audio.level' },
  { key: 'bass', label: 'audio.bass' },
  { key: 'mid', label: 'audio.mid' },
  { key: 'high', label: 'audio.high' },
  { key: 'hit', label: 'audio.hit', hit: true },
]

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(Number(v)) ? Number(v) : 0))
}

function pct(row: MixRow): number {
  if (!audio.value) return 0
  if (row.key === 'level') {
    const db = Number.isFinite(audio.value.dbFS) ? audio.value.dbFS : -120
    return Math.min(1, Math.max(0, (db + 72) / 72))
  }
  return clamp01(audio.value[row.key])
}

function val(row: MixRow): string {
  if (!audio.value) return t('common.na')
  if (row.key === 'level') {
    const db = audio.value.dbFS
    return Number.isFinite(db) ? `${db.toFixed(1)} dB` : t('common.na')
  }
  return `${Math.round(clamp01(audio.value[row.key]) * 100)}%`
}

// Replica of the Engine DJ performance screen. Telemetry (BPM, position,
// pitch, playing state) is real from the helper; the waveform shape is a
// decorative rendering, not audio data.
const decks = computed<DeckStatus[]>(() => {
  const live = show.status?.decks ?? []
  const base: DeckStatus[] = [
    { deck: 1, source: 'local', sourceId: '', master: false, lead: false, playing: false, cue: false, bpm: 0, currentBpm: 0, pitch: 0, beat: 0, positionMs: 0, stale: true, at: 0 },
    { deck: 2, source: 'local', sourceId: '', master: false, lead: false, playing: false, cue: false, bpm: 0, currentBpm: 0, pitch: 0, beat: 0, positionMs: 0, stale: true, at: 0 },
  ]
  for (const d of live) {
    const i = base.findIndex(b => b.deck === d.deck)
    if (i >= 0) base[i] = d
  }
  return base
})

const gridX = Array.from({ length: 21 }, (_, i) => i * 50)

// Playhead and cue sit at the centre of the lane; bar numbers count the
// current bar and the three that follow.
const playheadX = 500
const cueX = 480

const barLabels = computed(() => {
  const beat = decks.value[0].beat || 0
  const start = Math.max(1, Math.floor(beat / 4) + 1)
  return Array.from({ length: 4 }, (_, i) => ({ x: 100 + i * 250, label: String(start + i) }))
})

function beatTick(deck: DeckStatus): number {
  if (deck.stale || !deck.beat) return 0
  return (Math.floor(deck.beat) % 4) + 1
}

function mulberry32(seed: number) {
  let a = seed >>> 0
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const waveCache = new Map<number, string>()
function wavePath(deck: number): string {
  const cached = waveCache.get(deck)
  if (cached) return cached
  const rnd = mulberry32(deck * 7919 + 13)
  const n = 200
  const top: string[] = []
  const bottom: string[] = []
  for (let i = 0; i <= n; i++) {
    const x = (i / n) * 1000
    const pulse = 0.35 + 0.65 * Math.abs(Math.sin((i / n) * Math.PI * 16))
    const amp = (6 + rnd() * 34) * pulse
    top.push(`${x.toFixed(1)},${(50 - amp).toFixed(1)}`)
    bottom.push(`${x.toFixed(1)},${(50 + amp * (0.6 + rnd() * 0.4)).toFixed(1)}`)
  }
  const d = `M${top.join(' L')} L${bottom.reverse().join(' L')} Z`
  waveCache.set(deck, d)
  return d
}

function fmtTime(ms: number): string {
  if (!ms || ms < 0) return '0:00'
  const total = Math.floor(ms / 1000)
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

function fmtBpm(deck: DeckStatus): string {
  const bpm = deck.currentBpm || deck.bpm
  return deck.stale || !bpm ? '--.--' : bpm.toFixed(2)
}

function fmtPitch(deck: DeckStatus): string {
  return deck.stale ? '0.00%' : `${deck.pitch >= 0 ? '+' : ''}${deck.pitch.toFixed(2)}%`
}

const clock = ref('')
let clockTimer: ReturnType<typeof setInterval> | undefined
function tickClock() {
  const d = new Date()
  let h = d.getHours()
  const ampm = h >= 12 ? 'PM' : 'AM'
  h = h % 12 || 12
  clock.value = `${h}:${String(d.getMinutes()).padStart(2, '0')} ${ampm}`
}
onMounted(() => {
  tickClock()
  clockTimer = setInterval(tickClock, 15000)
})
onBeforeUnmount(() => clearInterval(clockTimer))
</script>
