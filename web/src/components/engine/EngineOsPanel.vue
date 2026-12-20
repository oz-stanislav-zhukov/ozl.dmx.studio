<template>
  <div class="eos" data-testid="engine-os">
    <section class="eos__decks">
      <div
        v-for="deck in decks" :key="deck.id" class="eos__deck" :class="'eos__deck--' + deck.id"
        :data-deck="deck.id" :data-live="deck.live" :data-deck-color="media[deck.id]?.deckColor || undefined"
        :data-deck-stale="presentation.stale.has(deck.id) || undefined"
        :style="deckStyle(deck.id)"
      >
        <div class="eos__deck-head">
          <span class="eos__deck-dot" :title="presentation.stale.has(deck.id) ? t('engine.lastSnapshot') : undefined"
            :role="presentation.stale.has(deck.id) ? 'img' : undefined"
            :aria-label="presentation.stale.has(deck.id) ? t('engine.lastSnapshot') : undefined">
            <UIIcon v-if="presentation.stale.has(deck.id)" name="clock-history" :size="8" />
          </span>
          <span class="eos__deck-name">Deck {{ deck.id }}</span>
          <EngineSource :service="media[deck.id]?.service" />
          <span v-if="presentation.stale.has(deck.id)" class="eos__deck-role eos__deck-role--stale">{{ t('engine.staleBadge') }}</span>
          <span v-else-if="deck.master || deck.lead" class="eos__deck-role">{{ t(deck.master ? 'overview.master' : 'overview.lead') }}</span>
          <span class="eos__deck-tail">
            <EngineMixerTrack
              variant="channel" :label="t('engine.channelFaderPosition', { channel: deck.id })"
              :position="deck.id === 1 ? mixer.ch1 : mixer.ch2" :stale="presentation.mixerStale"
              :interactive="fadersLive" :physical="physical(deck.id === 1 ? 'volume1' : 'volume2')"
              @set="v => sendDeck('volume', deck.id, v)"
            />
            <span class="eos__deck-state" :title="presentation.stale.has(deck.id) ? t('engine.lastSnapshot') : deck.sourceId || show.connectionError">{{ t(!deck.live || deck.playing === null ? 'overview.unknown' : deck.cue ? 'overview.cue' : deck.playing ? 'overview.playing' : 'overview.paused') }}</span>
          </span>
        </div>
        <EngineCover
          :artwork="assetOf(media[deck.id])?.artwork" :loaded="!!media[deck.id]"
          :loading="initialLoading || loadingArtwork(deck.id)" :musical-key="media[deck.id]?.key" :title="media[deck.id]?.title"
        />
        <button
          v-if="deckLive(deck)" type="button" class="eos__cover-play"
          :class="{ 'eos__cover-play--busy': deckBusy.has('play:' + deck.id) }"
          :aria-label="t('engine.playPause', { n: deck.id })" v-ui-interaction
          @click="sendDeck('play', deck.id)"
        >
          <UIIcon :name="deck.playing ? 'pause-fill' : 'play-fill'" :size="20" />
        </button>
        <div class="eos__deck-title" :aria-busy="initialLoading">
          <span v-if="initialLoading" class="eos__track-text eos__title-skeletons" :aria-label="t('status.loading')" role="status">
            <span class="eos__track-name" aria-hidden="true"><span class="eos__title-skeleton eos__skeleton" /></span>
            <span class="eos__deck-artist" aria-hidden="true"><span class="eos__artist-skeleton eos__skeleton" /></span>
          </span>
          <span v-else class="eos__track-text">
            <EngineTrackLine :id="'eos-track-' + deck.id" :key="deckTitle(deck.id)" class="eos__track-name" :text="deckTitle(deck.id)" />
            <EngineTrackLine
              v-if="media[deck.id]?.artist" :id="'eos-artist-' + deck.id" :key="media[deck.id]?.artist ?? undefined"
              class="eos__deck-artist" :text="media[deck.id]?.artist ?? ''"
            />
            <span v-else class="eos__deck-artist" aria-hidden="true" />
          </span>
        </div>
        <div class="eos__deck-meta">
          <div class="eos__deck-values">
            <span class="eos__meta-tempo">
              <span class="eos__meta-bpm">{{ fmtBpm(deck) }}</span>
              <small>BPM</small>
            </span>
            <span
              class="eos__meta-key" :style="keyBadgeStyle(media[deck.id]?.key)"
              :title="media[deck.id]?.key ? t('engine.trackKey') : t('engine.keyUnavailable')"
            >{{ media[deck.id]?.key || '--' }}</span>
            <span class="eos__meta-time">{{ positionText(deck.positionMs).split('.')[0] }}</span>
            <span class="eos__meta-pitch">{{ fmtPitch(deck) }}</span>
          </div>
          <div class="eos__deck-rhythm">
            <span class="eos__meta-beat" role="img" :aria-label="beatLabel(deck)" :title="t('engine.beat')">
              <span v-for="n in 4" :key="n" class="eos__beat-tick" :class="{ 'eos__beat-tick--on': beatTick(deck) === n }" />
            </span>
            <span class="eos__meta-slip" :data-slip="slip(deck) ?? 'unknown'"
              :title="slip(deck) === null ? t('engine.slipUnavailable') : undefined">{{ slip(deck) === null ? 'SLIP ·' : 'SLIP' }}</span>
          </div>
        </div>
        <EngineDeckOverview
          :wave="waveOf(deck.id)?.wave" :position-ms="previewOf(deck) ?? (deck.live ? deck.positionMs : null)"
          :warning="ending(deck)" :interactive="deckLive(deck)" @seek="(ms, done) => seek(deck.id, ms, done)"
        />
      </div>
      <div class="eos__xfader">
        <span class="eos__xfader-label" aria-hidden="true">{{ t('engine.crossfader') }}</span>
        <div class="eos__xfader-axis">
          <span aria-hidden="true">L</span>
          <EngineMixerTrack
            variant="crossfader"
            :label="t('engine.crossfaderPosition')"
            :position="mixer.crossfader"
            :enabled="mixer.crossfaderEnabled" :stale="presentation.mixerStale"
            :interactive="fadersLive" :physical="physical('crossfader')"
            @set="v => sendDeck('crossfader', undefined, v)"
          />
          <span aria-hidden="true">R</span>
        </div>
        <span v-if="mixer.crossfaderEnabled === false" class="eos__xfader-off" aria-hidden="true">
          {{ t('engine.crossfaderOff') }}
        </span>
      </div>
    </section>

    <section class="eos__waves">
      <EngineLane v-for="deck in decks" :key="deck.id" :deck="deck" :native-wave="waveOf(deck.id)?.wave" :detail-wave="waveOf(deck.id)?.detail" :detail-progress="waveOf(deck.id)?.detailProgress"
        :interactive="deckLive(deck)" :preview-ms="previewOf(deck)" @seek="(ms, done) => seek(deck.id, ms, done)"
      />
    </section>

    <section v-if="mixVisible" id="eos-mix" class="eos__mix" :aria-label="t('engine.masterMix')">
      <div class="eos__mix-head">
        <span class="eos__mix-title">{{ t('engine.masterMix') }}</span>
      </div>
      <div v-if="audio || audioSeen" class="eos__mix-bars">
        <div v-for="row in mixRows" :key="row.key" class="eos__mix-row">
          <span class="eos__mix-label">{{ t(row.label) }}</span>
          <span
            class="eos__mix-track"
            :class="{ 'eos__mix-track--hit': row.hit }"
            role="meter"
            :aria-label="t(row.label)"
            :aria-valuemin="0"
            :aria-valuemax="100"
            :aria-valuenow="Math.round(pct(row) * 100)"
            :aria-valuetext="val(row)"
          >
            <span class="eos__mix-segments" aria-hidden="true">
              <span
                class="eos__mix-fill"
                :style="{ '--eos-mix-level': pct(row) * 100 + '%' }"
              />
            </span>
          </span>
          <span class="eos__mix-value">{{ val(row) }}</span>
        </div>
      </div>
      <div v-else class="eos__mix-empty">{{ t('audio.unavailable') }}</div>
    </section>

    <EngineMidi v-if="bottom === 'midi'" />
    <aside class="eos__status">
      <button
        type="button"
        class="eos__status-btn"
        :class="{ 'eos__status-btn--on': mixVisible }"
        :aria-label="t('engine.masterMix')"
        aria-controls="eos-mix"
        :aria-pressed="mixVisible"
        v-tippy="{ content: t('engine.masterMix'), theme: 'ozl', placement: 'left' }"
        v-ui-interaction
        @click="bottom = mixVisible ? null : 'mix'"
      >
        <UIIcon name="activity" :size="14" />
      </button>
      <button type="button" class="eos__status-btn" :class="{ 'eos__status-btn--on': bottom === 'midi' }"
        :aria-label="t('engine.keyboard')" aria-controls="eos-midi" :aria-pressed="bottom === 'midi'"
        v-tippy="{ content: t('engine.keyboard'), theme: 'ozl', placement: 'left' }"
        v-ui-interaction @click="bottom = bottom === 'midi' ? null : 'midi'">
        <svg width="17" height="15" viewBox="0 0 18 16" fill="none" stroke="currentColor" aria-hidden="true">
          <rect x="1" y="2" width="16" height="12" rx="2"/>
          <path d="M5 2v12M9 2v12M13 2v12"/><path d="M5 2v7M9 2v7M13 2v7" stroke-width="2.4"/>
        </svg>
      </button>
      <button
        v-if="controlReady"
        type="button"
        class="eos__status-btn eos__deck-lock"
        :class="{ 'eos__status-btn--on': deckControlUnlocked, 'eos__deck-lock--error': !!controlProblem }"
        :aria-pressed="deckControlUnlocked"
        :aria-label="lockLabel"
        v-tippy="{ content: lockLabel, theme: 'ozl', placement: 'left' }"
        v-ui-interaction
        @click="deckControlUnlocked = !deckControlUnlocked"
      >
        <UIIcon :name="deckControlUnlocked ? 'unlock' : 'lock'" :size="14" />
      </button>
      <div class="eos__status-spacer" />
      <div class="eos__status-readings" role="list">
        <div v-for="reading in readings" :key="reading.id" class="eos__status-item eos__status-reading" :data-stat="reading.id"
          role="listitem" :title="reading.description" :aria-label="reading.description"
          v-tippy="{ content: reading.description, theme: 'ozl', placement: 'left' }">
          <UIIcon :name="reading.icon" :size="14" />
          <span>{{ statusPercent(reading.value) }}</span>
        </div>
      </div>
      <div class="eos__status-item eos__status-clock" :title="t('engine.pcTime')">{{ clock }}</div>
    </aside>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useShowStore } from '../../stores/show'
import { awakeStore } from '../../services/awakeStore'
import { positionText, type EngineDeck } from '../../services/engineTelemetry'
import { EnginePresentationCache } from '../../services/enginePresentation'
import { engineKeyInk } from '../../services/engineKeyInk'
import { useEngineAssets } from '../../services/engineAssets'
import { batteryIcon, engineSystem, statusPercent } from '../../services/engineSystem'
import EngineMidi from './EngineMidi.vue'
import { deckLights, nearTrackEnd } from '../../services/engineMixer'
import EngineMixerTrack from './EngineMixerTrack.vue'
import EngineLane from './EngineLane.vue'
import EngineSource from './EngineSource.vue'
import EngineDeckOverview from './EngineDeckOverview.vue'
import EngineCover from './EngineCover.vue'
import EngineTrackLine from './EngineTrackLine.vue'
import UIIcon from '../../shared/ui/UIIcon.vue'
import { deckBusy, deckControlError, deckControlUnlocked, deckFadersEnabled, sendDeck } from '../../services/deckControl'

const show = awakeStore(useShowStore())
const { t } = useI18n()
const audio = computed(() => show.connected && show.audioView?.available && show.audioView.state !== 'stale' ? show.audioView : null)
// Keep the meter rows in place (empty, no values) through a short link gap.
const audioSeen = ref(false)
watch(audio, value => { if (value) audioSeen.value = true }, { immediate: true })

const system = computed(() => engineSystem(show.status?.system, show.connected, show.statusElapsedMs))
function reading(id: string, icon: string, value: number | null, label: string) {
  return { id, icon, value, description: t(label) + ': ' + (value === null ? t('engine.statUnavailable') : statusPercent(value)) }
}
const readings = computed(() => [
  reading('battery', batteryIcon(system.value), system.value.battery, system.value.charging ? 'engine.charging' : 'engine.battery'),
  reading('cpu', 'cpu', system.value.cpu, 'overview.cpu'),
  reading('ram', 'memory', system.value.ram, 'engine.ram'),
])

const BOTTOM = 'ozldmx.engineBottom'
function savedBottom(): 'mix' | 'midi' | null {
  try {
    const saved = localStorage.getItem(BOTTOM)
    return saved === 'midi' ? 'midi' : saved === 'none' ? null : 'mix'
  } catch { return 'mix' }
}
const bottom = ref(savedBottom())
watch(bottom, next => {
  try { localStorage.setItem(BOTTOM, next ?? 'none') } catch { /* lasts until restart */ }
})
const mixVisible = computed(() => bottom.value === 'mix')

// Engine OS master mix: use only the existing helper readings.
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

const presentationCache = new EnginePresentationCache()
const presentation = computed(() => presentationCache.read(show.status, show.connected, show.statusElapsedMs, show.rtt, performance.now()))
const decks = computed(() => presentation.value.decks)
const media = computed(() => presentation.value.media)
const mixer = computed(() => presentation.value.mixer)
const lights = computed(() => deckLights(show.status, show.connected, show.statusElapsedMs + Math.max(0, show.rtt || 0) / 2))
function slip(deck: EngineDeck) {
  return deck.live && deck.source === 'local' && !presentation.value.stale.has(deck.id)
    ? lights.value?.slip[deck.id] ?? null : null
}
function ending(deck: EngineDeck) {
  return show.connected && deck.live && deck.playing === true && !presentation.value.stale.has(deck.id)
    && !!media.value[deck.id] && nearTrackEnd(deck.positionMs, waveOf(deck.id)?.wave?.duration, lights.value?.seconds ?? 30)
}
const initialLoading = computed(() => show.loading && show.status === null)
const assetOf = useEngineAssets(media)
// Waves survive a slow/dropped link: while a deck's media row is missing,
// keep drawing the last loaded wave until a different track is reported.
function waveOf(id: number) {
  const ref = media.value[id]
  return ref ? assetOf(ref) : assetOf.held(id)
}

// Deck control (0.6.36): only with the helper's capability, a live link and
// the tab unlocked; faders additionally need the opt-in setting.
const controlReady = computed(() => show.connected && !!show.status?.capabilities?.deckControl && !!show.status?.deckControlV1?.available)
const controlLive = computed(() => controlReady.value && deckControlUnlocked.value)
// A held snapshot is for reading only.
const deckLive = (deck: EngineDeck) => controlLive.value && deck.live && !presentation.value.stale.has(deck.id)
const fadersLive = computed(() => controlLive.value && deckFadersEnabled.value)
const controlProblem = computed(() => deckControlError.value || show.status?.deckControlV1?.seekError || '')
const lockLabel = computed(() => {
  const base = t(deckControlUnlocked.value ? 'engine.deckControlOpen' : 'engine.deckControlLocked')
  return controlProblem.value ? base + ' — ' + controlProblem.value : base
})
function physical(key: 'crossfader' | 'volume1' | 'volume2'): number | null {
  return show.status?.deckControlV1?.physical?.[key]?.value ?? null
}
// Scrub target per deck, drawn until the deck reports a nearby position.
const preview = ref<Record<number, { ms: number; at: number; done: boolean }>>({})
let previewTimer: ReturnType<typeof setTimeout> | undefined
function seek(id: number, ms: number, done: boolean) {
  const seconds = waveOf(id)?.wave?.duration
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return
  const target = Math.min(ms, seconds * 1000)
  preview.value = { ...preview.value, [id]: { ms: target, at: performance.now(), done } }
  sendDeck('seek', id, target / (seconds * 1000))
  clearTimeout(previewTimer)
  if (done) previewTimer = setTimeout(() => { preview.value = {} }, 2500)
}
function previewOf(deck: EngineDeck): number | null {
  const p = preview.value[deck.id]
  if (!p) return null
  if (p.done && deck.positionMs !== null && Math.abs(deck.positionMs - p.ms) < 600) return null
  return p.ms
}

function keyBadgeStyle(key: string | null | undefined) {
  const ink = engineKeyInk(key)
  return ink ? { '--eos-key-ink': ink } : undefined
}

function deckStyle(id: number) {
  const color = media.value[id]?.deckColor
  return color ? { '--eos-observed-deck-color': color } : undefined
}

function loadingArtwork(id: number): boolean {
  const track = media.value[id]
  return !!track?.artwork && (assetOf(track)?.artworkPending ?? true)
}

function deckTitle(id: number): string {
  return media.value[id]?.title ?? t('engine.noTitle')
}

function beatTick(deck: EngineDeck): number {
  return deck.phase === null ? 0 : Math.floor(deck.phase) + 1
}

function beatLabel(deck: EngineDeck): string {
  const n = beatTick(deck)
  return t('engine.beat') + ': ' + (n ? n + '/4' : t('common.na'))
}

function fmtBpm(deck: EngineDeck): string {
  return deck.bpm === null ? '--.--' : deck.bpm.toFixed(2)
}

function fmtPitch(deck: EngineDeck): string {
  return deck.pitch === null ? '—' : `${deck.pitch >= 0 ? '+' : ''}${deck.pitch.toFixed(2)}%`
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
onBeforeUnmount(() => { clearInterval(clockTimer); clearTimeout(previewTimer) })
</script>
