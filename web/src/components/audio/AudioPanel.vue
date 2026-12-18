<template>
  <div class="panel studio-workspace studio-audio">
    <WorkspaceHeader
      icon="soundwave"
      :title="t('audio.title')"
      :subtitle="flowText('subtitle')"
      :pending="show.dirty"
    />
    <nav class="studio-audio__jump" :aria-label="t('workbench.sections')">
      <a href="#audio-input" @click.prevent="jumpTo('audio-input')"><UIIcon name="mic" :size="12" />{{ t('workbench.input') }}</a>
      <a href="#audio-design" @click.prevent="jumpTo('audio-design')"><UIIcon name="lightbulb" :size="12" />{{ t('workbench.processing') }}</a>
      <a href="#audio-levels" @click.prevent="jumpTo('audio-levels')"><UIIcon name="soundwave" :size="12" />{{ t('workbench.levels') }}</a>
    </nav>

    <AudioSignalFlow :report="flow" :pending="show.dirty" />

    <section id="audio-input" tabindex="-1" class="section">
      <div class="section__header">
        <h2><UIIcon name="mic" :size="15" />{{ t('workbench.input') }}</h2>
      </div>
      <div class="section__body">
        <div class="field-row">
          <span class="field-row__label">{{ t('audio.mode') }}</span>
          <UISelect v-model="modeModel" :aria-label="t('audio.mode')" :options="modeOptions" :disabled="autoLocked" />
          <span class="field-row__value" />
        </div>
        <InputSensitivity
          :value="draft.audioGain"
          :audio="usableAudio"
          :analysis-scale-message="flowText('fullScale')"
          @update:value="onGainChange"
        />
        <div class="field-row">
          <span class="field-row__label">{{ t('audio.gate') }}</span>
          <UISlider v-model="draft.audioGateDB" :aria-label="t('audio.gate')" :min="-80" :max="-20" :step="1" />
          <span class="field-row__value">{{ draft.audioGateDB }}</span>
        </div>
        <div class="field-row">
          <span class="field-row__label">{{ t('audio.sensitivity') }}</span>
          <UISlider v-model="draft.audioSensitivity" :aria-label="t('audio.sensitivity')" :min="0.5" :max="3" :step="0.1" />
          <span class="field-row__value">{{ draft.audioSensitivity }}</span>
        </div>
      </div>
    </section>

    <section id="audio-design" tabindex="-1" class="section">
      <div class="section__header">
        <h2><UIIcon name="lightbulb" :size="15" />{{ t('audio.show') }}</h2>
      </div>
      <div class="section__body">
        <div class="field-row">
          <span class="field-row__label">{{ t('audio.showStyle') }}</span>
          <UISelect v-model="styleModel" :aria-label="t('audio.showStyle')" :options="styleOptions" :disabled="!showSupported || autoLocked" />
          <span class="field-row__value" />
        </div>
        <div class="field-row">
          <span class="field-row__label">{{ t('audio.showPhrase') }}</span>
          <UIInputNumber v-model="phraseModel" :aria-label="t('audio.showPhrase')" :min="4" :max="64" :step="1" :disabled="!showSupported || autoLocked" />
          <span class="field-row__value" />
        </div>
        <p class="section-note">{{ flow.studioAuto ? flowText('studioOwnsMode') : showSupported ? t('audio.showHint') : t('audio.showUnsupported') }}</p>
      </div>
    </section>

    <section class="section">
      <div class="section__header">
        <h2><UIIcon name="sliders2" :size="15" />{{ t('showProgram.title') }}</h2>
      </div>
      <div class="section__body">
        <ShowProgram :show-stage="false" />
      </div>
    </section>

    <section class="section" id="audio-levels" tabindex="-1">
      <div class="section__header">
        <h2><UIIcon name="soundwave" :size="15" />{{ t('workbench.readout') }}</h2>
        <span v-if="flow.input.hasSamples && flow.input.source" class="field-row__value">{{ audioSource }}</span>
      </div>
      <div class="section__body">
        <div v-if="!usableAudio" class="empty-state studio-audio__input-state">
          <UIIcon name="music-note-beamed" />
          <div>
            <strong>{{ levelState }}</strong>
            <p v-if="!flow.input.hasSamples">{{ flowText('noLiveLevels') }}</p>
          </div>
        </div>
        <template v-else>
          <div class="studio-audio__analyzer">
            <div class="studio-audio__meters">
              <h3>{{ t('audio.bands') }}</h3>
              <AudioMeters :audio="usableAudio" />
              <p>{{ flowText('hitNote') }}</p>
            </div>
            <AudioSpectrum :spectrum="spectrum" :spectrum-hz="spectrumHz" />
          </div>
          <p class="section-note">{{ flowText('analyzerLegend') }}</p>
        </template>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import WorkspaceHeader from '../overview/WorkspaceHeader.vue'
import './AudioPanel.scss'
import UIIcon from '../../shared/ui/UIIcon.vue'
import UISelect from '../../shared/ui/UISelect.vue'
import UIInputNumber from '../../shared/ui/UIInputNumber.vue'
import UISlider from '../../shared/ui/UISlider.vue'
import AudioMeters from './AudioMeters.vue'
import AudioSignalFlow from './AudioSignalFlow.vue'
import { audioFlow } from './audioFlow'
import { useAudioFlowI18n } from './audioFlowStrings'
import AudioSpectrum from './AudioSpectrum.vue'
import InputSensitivity from './InputSensitivity.vue'
import ShowProgram from './ShowProgram.vue'
import { useShowStore } from '../../stores/show'
import type { AudioStatus } from '../../services/types'

const { t } = useI18n({ useScope: 'global' })
const { t: flowText } = useAudioFlowI18n()
const show = useShowStore()
const draft = computed(() => show.draft)
const audio = computed<AudioStatus | null>(() => show.audioView)
const showSupported = computed(() => show.status?.capabilities?.lightingShow === 1)
const flow = computed(() => audioFlow(show.status, audio.value, show.connected, show.loading))
const autoLocked = computed(() => show.status?.capabilities?.studioAuto === 1 && show.status.config.studioAuto !== false)
const modeModel = computed<string>({
  get: () => flow.value.studioAuto ? 'hybrid' : draft.value.musicMode,
  set: value => {
    if (!autoLocked.value && (value === 'off' || value === 'beat' || value === 'audio' || value === 'hybrid')) {
      draft.value.musicMode = value
    }
  },
})
const styleModel = computed<string>({
  get: () => flow.value.studioAuto ? 'balanced' : draft.value.showStyle,
  set: value => {
    if (!autoLocked.value && (value === 'manual' || value === 'balanced' || value === 'energetic' || value === 'ambient')) {
      draft.value.showStyle = value
    }
  },
})
const phraseModel = computed<number>({
  get: () => flow.value.studioAuto ? flow.value.show.phraseBeats ?? Number.NaN : draft.value.showPhraseBeats,
  set: value => { if (!autoLocked.value) draft.value.showPhraseBeats = value },
})

const usableAudio = computed(() => {
  const value = audio.value
  if (!flow.value.input.hasSamples || !value || flow.value.input.db === null) return null
  return [value.level, value.bass, value.mid, value.high, value.hit].every(
    n => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1,
  ) ? value : null
})

const spectrum = computed(() => {
  const bands = usableAudio.value?.spectrum
  return Array.isArray(bands) && bands.length > 0 && bands.length <= 128
    && bands.every(n => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1) ? bands : undefined
})
const spectrumHz = computed(() => {
  const hz = usableAudio.value?.spectrumHz
  return Array.isArray(hz) && spectrum.value && hz.length === spectrum.value.length
    && hz.every(n => typeof n === 'number' && Number.isFinite(n) && n > 0) ? hz : undefined
})
const audioSource = computed(() => flow.value.input.master
  ? flowText('master')
  : flowText('inputSource', { source: flow.value.input.source }))
const levelState = computed(() => {
  if (flow.value.link !== 'live') return flowText(flow.value.link)
  if (flow.value.input.hasSamples) return flowText('incompleteLevels')
  const state = flow.value.input.state
  return flowText(state === 'live' || state === 'loading' || state === 'offline'
    ? 'input_unavailable' : `input_${state}`)
})

// Draft-only change; it reaches the helper through the existing Apply button.
function onGainChange(value: number) {
  show.draft.audioGain = value
}

function jumpTo(id: string) {
  const target = document.getElementById(id)
  const viewport = target?.closest<HTMLElement>('.main__body')
  if (!target || !viewport) return
  target.focus({ preventScroll: true })
  const navHeight = viewport.querySelector('.studio-audio__jump')?.getBoundingClientRect().height ?? 0
  const offset = target.getBoundingClientRect().top - viewport.getBoundingClientRect().top
  viewport.scrollTo({ top: Math.max(0, viewport.scrollTop + offset - navHeight - 8) })
}

const modeOptions = computed(() => [
  { value: 'off', label: t('audio.modeOff') },
  { value: 'beat', label: t('audio.modeBeat') },
  { value: 'audio', label: t('audio.modeAudio') },
  { value: 'hybrid', label: t('audio.modeHybrid') },
])

const styleOptions = computed(() => [
  { value: 'manual', label: t('audio.styleManual') },
  { value: 'balanced', label: t('audio.styleBalanced') },
  { value: 'energetic', label: t('audio.styleEnergetic') },
  { value: 'ambient', label: t('audio.styleAmbient') },
])
</script>