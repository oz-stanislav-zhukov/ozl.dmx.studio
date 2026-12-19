<template>
  <div class="overview studio-workspace studio-overview">
    <WorkspaceHeader
      icon="speedometer2"
      :title="t('overview.title')"
      :subtitle="t('overview.subtitle')"
      :pending="show.dirty"
    >
      <span class="workspace-indicator" :class="{ 'workspace-indicator--on': show.connected }">
        <UIIcon :name="show.connected ? 'broadcast' : 'plug'" :size="12" />
        {{ show.loading ? t('status.loading') : t(show.connected ? 'status.connected' : 'workbench.notReceiving') }}
      </span>
    </WorkspaceHeader>

    <div class="overview__decks">
      <section v-for="{ n, deck } in decks" :key="n" class="deck" :aria-label="t('overview.deck', { n })" :aria-busy="show.loading">
        <div class="studio-deck__top">
          <div class="deck__head">
            <UIIcon name="vinyl" :size="15" />
            <h2 class="deck__name">{{ t('overview.deck', { n }) }}</h2>
          </div>
          <div v-if="deck" class="deck__badges">
            <span v-if="deck.master" class="chip chip--on">{{ t('overview.master') }}</span>
            <span v-if="deck.lead" class="chip">{{ t('overview.lead') }}</span>
            <span v-if="deck.playing" class="chip chip--on"><UIIcon name="play" :size="10" />{{ t('overview.playing') }}</span>
            <span v-if="deck.cue" class="chip">{{ t('overview.cue') }}</span>
            <span v-if="!deck.playing && !deck.cue" class="chip">{{ t('overview.paused') }}</span>
          </div>
        </div>

        <dl v-if="deck" class="studio-deck__metrics">
          <div class="studio-deck__tempo">
            <dt>{{ t('overview.bpm') }}</dt>
            <dd>{{ formatTempo(deck) }} <small>BPM</small></dd>
          </div>
          <div><dt>{{ t('overview.position') }}</dt><dd>{{ formatPosition(deck.positionMs) }}</dd></div>
          <div><dt>{{ t('overview.pitch') }}</dt><dd>{{ formatPitch(deck) }}</dd></div>
          <div>
            <dt>{{ t('overview.beat') }}</dt>
            <dd class="beat">
              <span class="sr-only">{{ beatActive(deck) < 0 ? t('common.na') : beatActive(deck) + 1 }}</span>
              <span v-for="i in 4" :key="i" class="beat__dot" :class="{ 'beat__dot--on': beatActive(deck) === i - 1 }" />
            </dd>
          </div>
          <div class="studio-deck__source"><dt>{{ t('overview.source') }}</dt><dd :title="deck.sourceId">{{ deck.source || t('common.na') }}</dd></div>
        </dl>
        <div v-else-if="show.loading" class="studio-deck__skeleton" role="status" :aria-label="t('status.loading')">
          <span /><span /><span />
        </div>

        <p v-else class="deck__unknown">
          <i class="bi bi-question-circle" aria-hidden="true"></i>
          {{ deckError ? t('overview.deckError') : t('overview.noTelemetry') }}
        </p>
      </section>
    </div>

    <div v-if="bekParked" class="notice">
      <UIIcon name="info-circle" :size="13" />
      <span>{{ t('overview.bekParked') }}</span>
    </div>

    <section class="mix">
      <div class="mix__head">
        <h2><UIIcon name="soundwave" :size="15" />{{ t('overview.masterMix') }}</h2>
        <span v-if="audio" class="mix__source">{{ audio.source ?? '' }}</span>
      </div>

      <AudioMeters v-if="audio" :audio="audio" />
      <p v-else class="deck__unknown">
        <i class="bi bi-question-circle" aria-hidden="true"></i>
        {{ t('overview.unknown') }}
      </p>

      <InputSensitivity
        :value="show.draft.audioGain"
        :audio="audio"
        @update:value="onGainChange"
      />
    </section>

    <div class="overview__row">
      <AudioSpectrum :spectrum="audio?.spectrum" :spectrum-hz="audio?.spectrumHz" />
      <LevelHistory :audio="audioRaw" />
    </div>

    <SystemMonitor />

    <OverviewFixtures />
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import WorkspaceHeader from '../overview/WorkspaceHeader.vue'
import UIIcon from '../../shared/ui/UIIcon.vue'
import { useShowStore } from '../../stores/show'
import AudioMeters from '../audio/AudioMeters.vue'
import AudioSpectrum from '../audio/AudioSpectrum.vue'
import LevelHistory from '../audio/LevelHistory.vue'
import InputSensitivity from '../audio/InputSensitivity.vue'
import SystemMonitor from './SystemMonitor.vue'
import OverviewFixtures from './OverviewFixtures.vue'
import './studio-overview.scss'
import { isCanonicalBekboes } from '../../app/bekboes'
import { deckPitchPercent, freshDeckSamples } from '../../services/engineTelemetry'
import type { AudioStatus, DeckStatus } from '../../services/types'

const show = useShowStore()
const { t } = useI18n()

const decks = computed(() => {
  const samples = freshDeckSamples(show.status, show.connected, show.statusElapsedMs)
  return [1, 2].map(n => ({ n, deck: samples.get(n)?.sample ?? null }))
})

function formatTempo(deck: DeckStatus) {
  const bpm = deck.currentBpm || deck.bpm
  return Number.isFinite(bpm) && bpm > 0 ? bpm.toFixed(1) : t('common.na')
}

const deckError = computed(() => show.status?.deckError ?? '')

// status.audio is the master mix only; audioView is fresh real audio or null.
const audio = computed<AudioStatus | null>(() => {
  const a = show.audioView
  if (!a || !show.connected) return null
  if (!a.available || a.state === 'stale') return null
  return a
})

// LevelHistory manages its own gaps/stale state, so it receives the raw view.
const audioRaw = computed(() => show.audioView)

// Concise parked notice: canonical BEKBOES fixture with motor movement off.
const bekParked = computed(() =>
  show.draft.patch.some(f => isCanonicalBekboes(f.profile) && f.motionEnabled !== true)
)

// Draft-only change; it reaches the helper through the existing Apply button.
function onGainChange(value: number) {
  show.draft.audioGain = value
}

function formatPitch(deck: DeckStatus) {
  const pitch = deckPitchPercent(deck)
  return pitch === null ? t('common.na') : `${pitch >= 0 ? '+' : ''}${pitch.toFixed(2)}%`
}

function formatPosition(ms: number) {
  const total = Math.max(0, ms || 0)
  const m = Math.floor(total / 60000)
  const s = Math.floor((total % 60000) / 1000)
  const d = Math.floor((total % 1000) / 100)
  return `${m}:${String(s).padStart(2, '0')}.${d}`
}

function beatActive(d: DeckStatus) {
  return Number.isFinite(d.beat) ? Math.floor(d.beat) % 4 : -1
}
</script>