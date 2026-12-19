<template>
  <div class="audio-settings">
    <div class="audio-settings__source">
      <UIIcon name="soundwave" :size="15" />
      <strong>{{ usableAudio ? audioSource : levelState }}</strong>
      <span v-if="flow.clock.bpm !== null">{{ flow.clock.bpm.toFixed(1) }} BPM</span>
    </div>
    <div v-if="usableAudio" class="audio-settings__meters">
      <AudioMeters :audio="usableAudio" />
      <AudioSpectrum v-if="spectrum" :spectrum="spectrum" :spectrum-hz="spectrumHz" />
    </div>
    <div v-if="!autoLocked" class="field-row">
      <span class="field-row__label">{{ t('audio.mode') }}</span>
      <UISelect v-model="modeModel" :aria-label="t('audio.mode')" :options="modeOptions" />
      <span class="field-row__value" />
    </div>
    <InputSensitivity compact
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
    <details class="audio-settings__details">
      <summary>{{ flowText('flowTitle') }}</summary>
      <AudioSignalFlow :report="flow" :pending="show.dirty" />
    </details>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import './AudioPanel.scss'
import UIIcon from '../../shared/ui/UIIcon.vue'
import UISelect from '../../shared/ui/UISelect.vue'
import UISlider from '../../shared/ui/UISlider.vue'
import AudioMeters from './AudioMeters.vue'
import AudioSignalFlow from './AudioSignalFlow.vue'
import { audioFlow } from './audioFlow'
import { useAudioFlowI18n } from './audioFlowStrings'
import AudioSpectrum from './AudioSpectrum.vue'
import InputSensitivity from './InputSensitivity.vue'
import { useShowStore } from '../../stores/show'
import type { AudioStatus } from '../../services/types'

const { t } = useI18n({ useScope: 'global' })
const { t: flowText } = useAudioFlowI18n()
const show = useShowStore()
const draft = computed(() => show.draft)
const audio = computed<AudioStatus | null>(() => show.audioView)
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

const modeOptions = computed(() => [
  { value: 'off', label: t('audio.modeOff') },
  { value: 'beat', label: t('audio.modeBeat') },
  { value: 'audio', label: t('audio.modeAudio') },
  { value: 'hybrid', label: t('audio.modeHybrid') },
])

</script>
