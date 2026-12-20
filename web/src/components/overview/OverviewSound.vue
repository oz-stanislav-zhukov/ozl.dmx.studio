<template>
  <section class="ov-card ov-sound" :aria-label="t('overview.masterMix')">
    <div class="ov-sound__level">
      <h2>{{ t('overview.masterMix') }}</h2>
      <p class="ov-sound__db"><strong>{{ audio && Number.isFinite(audio.dbFS) ? audio.dbFS.toFixed(1) : '--' }}</strong><small>dB</small></p>
      <dl class="ov-bands">
        <div v-for="row in bands" :key="row.key" :data-hit="row.key === 'hit' || undefined">
          <dt>{{ t(row.label) }}</dt>
          <dd class="ov-bar" aria-hidden="true"><i :style="{ '--part': row.part }" /></dd>
          <dd>{{ audio ? Math.round(row.part * 100) + '%' : '--' }}</dd>
        </div>
      </dl>
    </div>
    <AudioSpectrum :spectrum="audio?.spectrum" :spectrum-hz="audio?.spectrumHz" />
    <LevelHistory :audio="show.audioView" />
    <div class="ov-sound__gain">
      <InputSensitivity compact :value="show.draft.audioGain" :audio="audio" @update:value="value => { draft.audioGain = value }" />
      <button v-tippy="{ content: t('audio.gainHint'), theme: 'ozl' }" type="button" class="ov-hint" :aria-label="t('audio.gainHint')"><UIIcon name="info-circle" :size="14" /></button>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import UIIcon from '../../shared/ui/UIIcon.vue'
import AudioSpectrum from '../audio/AudioSpectrum.vue'
import LevelHistory from '../audio/LevelHistory.vue'
import InputSensitivity from '../audio/InputSensitivity.vue'
import type { useShowStore } from '../../stores/show'

// Real master mix readings of the helper. The gain goes to the draft only.
const props = defineProps<{ show: ReturnType<typeof useShowStore> }>()
const { t } = useI18n()
const draft = computed(() => props.show.draft)
const audio = computed(() => {
  const a = props.show.audioView
  return a && props.show.connected && a.available && a.state !== 'stale' ? a : null
})
const bands = computed(() => (['bass', 'mid', 'high', 'hit'] as const).map(key => ({
  key, label: 'audio.' + key, part: Math.min(1, Math.max(0, Number(audio.value?.[key]) || 0)),
})))
</script>
