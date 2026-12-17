<template>
  <div class="overview">
    <div class="panel-title">
      <h1>{{ t('overview.title') }}</h1>
      <p>{{ t('overview.subtitle') }}</p>
    </div>

    <div class="overview__decks">
      <section v-for="n in [1, 2]" :key="n" class="deck">
        <div class="deck__head">
          <span class="deck__name">{{ t('overview.deck', { n }) }}</span>
          <span v-if="deckOf(n)" class="deck__badges">
            <span v-if="deckOf(n)!.master" class="chip chip--on">{{ t('overview.master') }}</span>
            <span v-if="deckOf(n)!.lead" class="chip chip--on">{{ t('overview.lead') }}</span>
            <span v-if="deckOf(n)!.playing" class="chip chip--on">{{ t('overview.playing') }}</span>
            <span v-if="deckOf(n)!.cue" class="chip">{{ t('overview.cue') }}</span>
            <span v-if="!deckOf(n)!.playing && !deckOf(n)!.cue" class="chip">{{ t('overview.paused') }}</span>
          </span>
        </div>

        <div v-if="deckOf(n)" class="deck__rows">
          <span class="deck__label">{{ t('overview.source') }}</span>
          <span class="deck__value" :title="deckOf(n)!.sourceId">{{ deckOf(n)!.source }}</span>
          <span class="deck__label">{{ t('overview.bpm') }}</span>
          <span class="deck__value">{{ (deckOf(n)!.currentBpm || deckOf(n)!.bpm).toFixed(1) }}</span>
          <span class="deck__label">{{ t('overview.pitch') }}</span>
          <span class="deck__value">{{ signed(deckOf(n)!.pitch) }}</span>
          <span class="deck__label">{{ t('overview.position') }}</span>
          <span class="deck__value">{{ formatPosition(deckOf(n)!.positionMs) }}</span>
          <span class="deck__label">{{ t('overview.beat') }}</span>
          <span class="deck__value beat">
            <span
              v-for="i in 4"
              :key="i"
              class="beat__dot"
              :class="{ 'beat__dot--on': beatActive(deckOf(n)!) === i - 1 }"
            />
          </span>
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
        <h2>{{ t('overview.masterMix') }}</h2>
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
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import UIIcon from '../../shared/ui/UIIcon.vue'
import { useShowStore } from '../../stores/show'
import AudioMeters from '../audio/AudioMeters.vue'
import AudioSpectrum from '../audio/AudioSpectrum.vue'
import LevelHistory from '../audio/LevelHistory.vue'
import InputSensitivity from '../audio/InputSensitivity.vue'
import SystemMonitor from './SystemMonitor.vue'
import { isCanonicalBekboes } from '../../app/bekboes'
import type { AudioStatus, DeckStatus } from '../../services/types'

const show = useShowStore()
const { t } = useI18n()

// Telemetry gate: connected link and deck data younger than 1500 ms.
const decksFresh = computed(() => {
  const s = show.status
  return show.connected && !!s && Number.isFinite(s.decksAgeMs) && s.decksAgeMs! >= 0 && s.decksAgeMs! < 1500
})

function deckOf(n: number): DeckStatus | null {
  const d = show.status?.decks?.find(x => x.deck === n)
  if (!decksFresh.value || !d || d.stale) return null
  return d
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

function signed(v: number) {
  return `${v >= 0 ? '+' : ''}${v.toFixed(1)}`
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