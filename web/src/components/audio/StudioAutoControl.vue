<template>
  <!-- Moved from the old Console tab: the only two controls that still act
       while the Studio drives the light. -->
  <section class="studio-auto" :data-owner="ownership.state" aria-labelledby="studio-auto-label">
    <UIIcon class="studio-auto__icon" :name="ownership.applied === true ? 'sparkles' : 'sliders'" :size="17" />
    <div class="studio-auto__copy">
      <div class="studio-auto__heading">
        <h3 id="studio-auto-label">{{ autoCopy.title }}</h3>
        <span class="studio-auto__state" role="status">{{ autoCopy[ownership.state] }}</span>
        <UIIcon name="info-circle" :size="13" class="studio-auto__info" tabindex="0" :aria-label="ownershipHint" v-tippy="{ content: ownershipHint, theme: 'ozl', maxWidth: 280 }" />
      </div>
      <p v-if="ownership.applied === true">{{ autoCopy.clockLabel }}: {{ autoTempoText }}</p>
    </div>
    <UISwitch v-model="studioAuto" :disabled="ownership.disabled" aria-labelledby="studio-auto-label" />
  </section>
  <div class="field-row">
    <span class="field-row__label">{{ intensityLabel }}</span>
    <UISlider v-model="intensityModel" :aria-label="intensityLabel" :disabled="ownership.locked" :min="0" :max="255" :step="1"
      :aria-valuetext="ownership.applied === true && appliedCap === null ? t('common.na') : undefined" />
    <span class="field-row__value">{{ ownership.applied === true ? (appliedCap ?? '-') : show.draft.intensity }}</span>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import UIIcon from '../../shared/ui/UIIcon.vue'
import UISlider from '../../shared/ui/UISlider.vue'
import UISwitch from '../../shared/ui/UISwitch.vue'
import { useShowStore } from '../../stores/show'
import { studioAutoMasterCap, studioAutoOwnership, studioAutoTempo } from '../../services/studioAuto'
import { useConsoleAutoStrings } from './studioAutoStrings'
import './studio-auto.scss'

const { t } = useI18n()
const show = useShowStore()
const { copy: autoCopy, tempoFormat } = useConsoleAutoStrings()
const ownership = computed(() => studioAutoOwnership(show.status, show.draft, show.connected, show.busy, show.loading))
const studioAuto = computed({
  get: () => ownership.value.requested,
  set: (enabled: boolean) => { if (!ownership.value.disabled) show.draft.studioAuto = enabled },
})
const appliedCap = computed(() => studioAutoMasterCap(show.status, show.connected))
const intensityLabel = computed(() => ownership.value.applied === true ? autoCopy.value.cap : t('console.intensity'))
const intensityModel = computed({
  get: () => ownership.value.applied === true ? appliedCap.value ?? 0 : show.draft.intensity,
  set: (value: number) => { if (!ownership.value.locked) show.draft.intensity = value },
})
const ownershipHint = computed(() => {
  const mode = ownership.value
  const copy = autoCopy.value
  if (mode.state === 'loading') return copy.loadingHint
  if (mode.state === 'offline') return mode.applied === true ? copy.offlineAuto : copy.offlineHint
  if (mode.state === 'legacy') return copy.legacyHint
  if (mode.state === 'unknown') return copy.unknownHint
  if (!mode.stopped) return mode.pending ? copy.stopPending : mode.applied ? copy.autoRunningHint : copy.stopFirst
  if (mode.pending) return mode.requested ? copy.pendingOn : copy.pendingOff
  return mode.applied ? copy.autoHint : copy.manualHint
})
const autoTempoText = computed(() => {
  const tempo = studioAutoTempo(show.status, show.connected)
  const copy = autoCopy.value
  if (!tempo) return copy.noClock
  const value = tempoFormat.value.format(tempo.bpm) + ' BPM'
  if (tempo.kind === 'reference') return [copy.reference, value].join(' · ')
  const source = tempo.origin ? copy[tempo.origin] : null
  const deck = tempo.deck !== null ? copy.deck + ' ' + tempo.deck : copy.genericDeck
  return [source, deck, value, tempo.paused ? copy.pause : null].filter(Boolean).join(' · ')
})
</script>
