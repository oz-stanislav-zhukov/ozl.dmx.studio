<template>
  <div class="panel">
    <div class="panel-title">
      <h1>{{ t('audio.title') }}</h1>
      <p>{{ t('audio.subtitle') }}</p>
    </div>

    <section class="section">
      <div class="section__header"><h2>{{ t('audio.mode') }}</h2></div>
      <div class="section__body">
        <div class="field-row">
          <span class="field-row__label">{{ t('audio.mode') }}</span>
          <UISelect v-model="draft.musicMode" :options="modeOptions" />
          <span class="field-row__value" />
        </div>
        <InputSensitivity
          :value="draft.audioGain"
          :audio="audio"
          @update:value="onGainChange"
        />
        <div class="field-row">
          <span class="field-row__label">{{ t('audio.gate') }}</span>
          <UISlider v-model="draft.audioGateDB" :min="-80" :max="-20" :step="1" />
          <span class="field-row__value">{{ draft.audioGateDB }}</span>
        </div>
        <div class="field-row">
          <span class="field-row__label">{{ t('audio.sensitivity') }}</span>
          <UISlider v-model="draft.audioSensitivity" :min="0.5" :max="3" :step="0.1" />
          <span class="field-row__value">{{ draft.audioSensitivity }}</span>
        </div>
      </div>
    </section>

    <section class="section">
      <div class="section__header"><h2>{{ t('audio.show') }}</h2></div>
      <div class="section__body">
        <div class="field-row">
          <span class="field-row__label">{{ t('audio.showStyle') }}</span>
          <UISelect v-model="draft.showStyle" :options="styleOptions" :disabled="!showSupported" />
          <span class="field-row__value" />
        </div>
        <div class="field-row">
          <span class="field-row__label">{{ t('audio.showPhrase') }}</span>
          <UIInputNumber v-model="draft.showPhraseBeats" :min="4" :max="64" :step="1" :disabled="!showSupported" />
          <span class="field-row__value" />
        </div>
        <p class="section-note">{{ showSupported ? t('audio.showHint') : t('audio.showUnsupported') }}</p>
      </div>
    </section>

    <section class="section">
      <div class="section__header"><h2>{{ t('showProgram.title') }}</h2></div>
      <div class="section__body">
        <ShowProgram />
      </div>
    </section>

    <section class="section">
      <div class="section__header">
        <h2>{{ t('audio.bands') }}</h2>
        <span v-if="audio?.source" class="field-row__value">{{ t('audio.source') }}: {{ audio.source }}</span>
      </div>
      <div class="section__body">
        <div v-if="!audio || !audio.available" class="empty-state">
          <UIIcon name="music-note-beamed" />
          <span>{{ draft.musicMode === 'off' ? t('audio.disabled') : t('audio.unavailable') }}</span>
        </div>
        <template v-else>
          <div v-if="audio.error" class="notice">
            <UIIcon name="warning" :size="13" />
            <span>{{ audio.error }}</span>
          </div>
          <AudioMeters :audio="audio" />
          <AudioSpectrum :spectrum="audio.spectrum" :spectrum-hz="audio.spectrumHz" />
        </template>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import UIIcon from '../../shared/ui/UIIcon.vue'
import UISelect from '../../shared/ui/UISelect.vue'
import UIInputNumber from '../../shared/ui/UIInputNumber.vue'
import UISlider from '../../shared/ui/UISlider.vue'
import AudioMeters from './AudioMeters.vue'
import AudioSpectrum from './AudioSpectrum.vue'
import InputSensitivity from './InputSensitivity.vue'
import ShowProgram from './ShowProgram.vue'
import { useShowStore } from '../../stores/show'
import type { AudioStatus } from '../../services/types'

const { t } = useI18n()
const show = useShowStore()
const draft = computed(() => show.draft)
const audio = computed<AudioStatus | null>(() => show.audioView)
const showSupported = computed(() => show.status?.capabilities?.lightingShow === 1)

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

const styleOptions = computed(() => [
  { value: 'manual', label: t('audio.styleManual') },
  { value: 'balanced', label: t('audio.styleBalanced') },
  { value: 'energetic', label: t('audio.styleEnergetic') },
  { value: 'ambient', label: t('audio.styleAmbient') },
])
</script>

<style scoped>
.section-note {
  margin: 4px 2px 0;
  font-size: 12px;
  line-height: 1.35;
  color: var(--color-text-secondary);
}
</style>