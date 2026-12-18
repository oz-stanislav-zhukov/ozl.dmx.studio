<template>
  <div class="panel panel--console studio-workspace studio-console">
    <WorkspaceHeader
      icon="sliders"
      :title="t('console.title')"
      :subtitle="t('console.subtitle')"
      :pending="show.dirty"
    />

    <section class="console-automation" :data-owner="ownership.state" aria-labelledby="console-auto-label">
      <UIIcon class="console-automation__icon" :name="ownership.applied === true ? 'sparkles' : 'sliders'" :size="17" />
      <div class="console-automation__copy">
        <div class="console-automation__heading">
          <h2 id="console-auto-label">{{ autoCopy.title }}</h2>
          <span class="console-automation__state" role="status">{{ autoCopy[ownership.state] }}</span>
        </div>
        <p id="console-auto-hint">{{ ownershipHint }}</p>
      </div>
      <UISwitch
        id="console-studio-auto"
        v-model="studioAuto"
        class="console-automation__switch"
        :disabled="ownership.disabled"
        aria-labelledby="console-auto-label"
        aria-describedby="console-auto-hint"
      />
    </section>

    <div class="console-surface" :data-delegated="ownership.locked">
      <section class="console-bank console-bank--master" aria-labelledby="console-master">
        <header class="console-bank__head">
          <h2 id="console-master"><UIIcon name="palette" :size="15" />{{ t('workbench.master') }}</h2>
          <span v-if="!ownership.locked" class="color-chip" role="img" :style="{ background: colorChip }" :aria-label="t('console.color')" :title="t('console.color')" />
        </header>
        <div class="console-bank__rows">
          <div class="field-row console-row console-row--master">
            <span class="field-row__label">{{ intensityLabel }}</span>
            <UISlider
              v-model="intensityModel" class="studio-fader" data-channel="intensity"
              :style="faderStyle(intensityModel, 255)" :aria-label="intensityLabel" :disabled="ownership.locked"
              :aria-valuetext="ownership.applied === true && appliedCap === null ? t('common.na') : undefined"
              :min="0" :max="255" :step="1"
            />
            <span class="field-row__value">{{ ownership.applied === true ? (appliedCap ?? '—') : draft.intensity }}</span>
          </div>
          <div class="field-row console-row">
            <span class="field-row__label">{{ t('console.red') }}</span>
            <UISlider
              v-model="draft.red" class="studio-fader" data-channel="red"
              :style="faderStyle(draft.red, 255)" :aria-label="t('console.red')" :disabled="ownership.locked"
              :min="0" :max="255" :step="1"
            />
            <span class="field-row__value">{{ draft.red }}</span>
          </div>
          <div class="field-row console-row">
            <span class="field-row__label">{{ t('console.green') }}</span>
            <UISlider
              v-model="draft.green" class="studio-fader" data-channel="green"
              :style="faderStyle(draft.green, 255)" :aria-label="t('console.green')" :disabled="ownership.locked"
              :min="0" :max="255" :step="1"
            />
            <span class="field-row__value">{{ draft.green }}</span>
          </div>
          <div class="field-row console-row">
            <span class="field-row__label">{{ t('console.blue') }}</span>
            <UISlider
              v-model="draft.blue" class="studio-fader" data-channel="blue"
              :style="faderStyle(draft.blue, 255)" :aria-label="t('console.blue')" :disabled="ownership.locked"
              :min="0" :max="255" :step="1"
            />
            <span class="field-row__value">{{ draft.blue }}</span>
          </div>
          <div class="field-row console-row">
            <span class="field-row__label">{{ t('console.white') }}</span>
            <UISlider
              v-model="draft.white" class="studio-fader" data-channel="white"
              :style="faderStyle(draft.white, 255)" :aria-label="t('console.white')" :disabled="ownership.locked"
              :min="0" :max="255" :step="1"
            />
            <span class="field-row__value">{{ draft.white }}</span>
          </div>
        </div>
      </section>

      <section class="console-bank console-bank--motion" aria-labelledby="console-motion">
        <header class="console-bank__head">
          <h2 id="console-motion"><UIIcon name="arrows-move" :size="15" />{{ t('console.movement') }}</h2>
        </header>
        <div class="console-bank__rows">
          <div class="field-row console-row">
            <span class="field-row__label">{{ t('console.pan') }}</span>
            <UISlider
              v-model="draft.pan" class="studio-fader" data-channel="pan"
              :style="faderStyle(draft.pan, 65535)" :aria-label="t('console.pan')" :disabled="ownership.locked"
              :min="0" :max="65535" :step="1"
            />
            <span class="field-row__value">{{ draft.pan }}</span>
          </div>
          <div class="field-row console-row">
            <span class="field-row__label">{{ t('console.tilt') }}</span>
            <UISlider
              v-model="draft.tilt" class="studio-fader" data-channel="tilt"
              :style="faderStyle(draft.tilt, 65535)" :aria-label="t('console.tilt')" :disabled="ownership.locked"
              :min="0" :max="65535" :step="1"
            />
            <span class="field-row__value">{{ draft.tilt }}</span>
          </div>
          <div class="field-row console-row">
            <span class="field-row__label">{{ t('console.width') }}</span>
            <UISlider
              v-model="draft.width" class="studio-fader" data-channel="width"
              :style="faderStyle(draft.width, 32767)" :aria-label="t('console.width')" :disabled="ownership.locked"
              :min="0" :max="32767" :step="1"
            />
            <span class="field-row__value">{{ draft.width }}</span>
          </div>
          <div class="field-row console-row">
            <span class="field-row__label">{{ t('console.height') }}</span>
            <UISlider
              v-model="draft.height" class="studio-fader" data-channel="height"
              :style="faderStyle(draft.height, 32767)" :aria-label="t('console.height')" :disabled="ownership.locked"
              :min="0" :max="32767" :step="1"
            />
            <span class="field-row__value">{{ draft.height }}</span>
          </div>
          <div class="field-row console-row">
            <span class="field-row__label">{{ t('console.effect') }}</span>
            <UISelect
              :key="ownership.locked ? 'delegated' : 'manual'"
              v-model="draft.effect"
              :aria-label="t('console.effect')"
              :options="effectOptions"
              :disabled="ownership.locked"
            />
          </div>
        </div>
      </section>

      <section class="console-bank console-bank--timing" aria-labelledby="console-timing">
        <header class="console-bank__head">
          <h2 id="console-timing"><UIIcon name="stopwatch" :size="15" />{{ t('console.timing') }}</h2>
        </header>
        <p v-if="ownership.applied === true" class="console-clock">
          <span>{{ autoCopy.clockLabel }}:</span>
          {{ autoTempoText }}
        </p>
        <div class="console-bank__rows">
          <div class="field-row console-row">
            <span class="field-row__label">{{ t('console.bpm') }}</span>
            <UIInputNumber v-model="draft.bpm" :aria-label="t('console.bpm')" :disabled="ownership.locked" :min="20" :max="300" :step="1" />
          </div>
          <div class="field-row console-row">
            <span class="field-row__label">{{ t('console.speed') }}</span>
            <UIInputNumber v-model="draft.speed" :aria-label="t('console.speed')" :disabled="ownership.locked" :min="1" :max="64" :step="1" />
          </div>
          <div class="field-row console-row">
            <span class="field-row__label">{{ t('console.phrase') }}</span>
            <UIInputNumber v-model="draft.phraseBeats" :aria-label="t('console.phrase')" :disabled="ownership.locked" :min="0" :max="256" :step="1" />
          </div>
          <div class="field-row console-row">
            <span class="field-row__label">{{ t('console.followDeck') }}</span>
            <UISwitch v-model="draft.followDeck" :aria-label="t('console.followDeck')" :disabled="ownership.locked" />
          </div>
          <div class="field-row console-row">
            <span class="field-row__label">{{ t('console.midiClock') }}</span>
            <UISwitch v-model="draft.midiClock" :aria-label="t('console.midiClock')" :disabled="ownership.locked" />
          </div>
        </div>
      </section>

      <section class="console-bank console-bank--smoke" aria-labelledby="console-smoke">
        <header class="console-bank__head">
          <h2 id="console-smoke"><UIIcon name="cloud-haze2" :size="15" />{{ t('console.smokeSettings') }}</h2>
        </header>
        <div class="console-bank__rows">
          <div class="field-row console-row">
            <span class="field-row__label">{{ t('console.smokeArm') }}</span>
            <UISwitch v-model="draft.smokeArmed" :aria-label="t('console.smokeArm')" />
          </div>
          <div class="field-row console-row">
            <span class="field-row__label">{{ t('console.smokeLevel') }}</span>
            <UISlider
              v-model="draft.smokeLevel" class="studio-fader" data-channel="smoke"
              :style="faderStyle(draft.smokeLevel, 255)" :aria-label="t('console.smokeLevel')"
              :min="0" :max="255" :step="1"
            />
            <span class="field-row__value">{{ draft.smokeLevel }}</span>
          </div>
          <div class="field-row console-row">
            <span class="field-row__label">{{ t('console.smokeInterval') }}</span>
            <UIInputNumber v-model="draft.smokeInterval" :aria-label="t('console.smokeInterval')" :min="1" :max="3600" :step="1" />
          </div>
          <div class="field-row console-row">
            <span class="field-row__label">{{ t('console.smokeDuration') }}</span>
            <UIInputNumber v-model="draft.smokeDuration" :aria-label="t('console.smokeDuration')" :min="0" :max="60" :step="0.1" />
          </div>
        </div>
        <div class="console-smoke-manual">
          <button
            type="button"
            class="ui-button smoke-btn"
            :class="{ 'smoke-btn--held': smokeHeld }"
            :disabled="!smokeAvailable"
            aria-describedby="console-smoke-hint"
            v-tippy="{ content: smokeTip, theme: 'ozl' }"
            @pointerdown="smokePress"
            @pointerup="smokeRelease"
            @pointercancel="smokeRelease"
            @lostpointercapture="smokeRelease"
            @keydown.enter.prevent="smokePress"
            @keydown.space.prevent="smokePress"
            @keyup.enter="smokeRelease"
            @keyup.space="smokeRelease"
            @blur="smokeRelease"
          >
            <UIIcon name="wave" :size="13" />
            {{ smokeHeld ? t('console.smokeHeld') : t('console.smoke') }}
          </button>
          <p id="console-smoke-hint" class="console-smoke-manual__hint">{{ smokeTip }}</p>
        </div>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import WorkspaceHeader from '../overview/WorkspaceHeader.vue'
import './ConsolePanel.scss'
import UIIcon from '../../shared/ui/UIIcon.vue'
import UISelect from '../../shared/ui/UISelect.vue'
import UIInputNumber from '../../shared/ui/UIInputNumber.vue'
import UISlider from '../../shared/ui/UISlider.vue'
import UISwitch from '../../shared/ui/UISwitch.vue'
import { useShowStore } from '../../stores/show'
import { studioAutoMasterCap, studioAutoOwnership, studioAutoTempo } from '../../services/studioAuto'
import { useConsoleAutoStrings } from './consoleAutoStrings'

const { t } = useI18n()
const show = useShowStore()
const draft = computed(() => show.draft)
const { copy: autoCopy, tempoFormat } = useConsoleAutoStrings()
const ownership = computed(() => studioAutoOwnership(show.status, show.draft, show.connected, show.busy, show.loading))
const studioAuto = computed({
  get: () => ownership.value.requested,
  set: (enabled: boolean) => {
    if (!ownership.value.disabled) show.draft.studioAuto = enabled
  },
})
const intensityLabel = computed(() => ownership.value.applied === true ? autoCopy.value.cap : t('console.intensity'))
const appliedCap = computed(() => studioAutoMasterCap(show.status, show.connected))
const intensityModel = computed({
  get: () => ownership.value.applied === true ? appliedCap.value ?? 0 : draft.value.intensity,
  set: (value: number) => {
    if (!ownership.value.locked) draft.value.intensity = value
  },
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
const effectOptions=['Circle','8-Figure','Pan-Tilt Sweep','Static'].map(value=>({value,label:value}))

const colorChip = computed(() => {
  const d = show.draft
  return `rgb(${clamp255(d.red)}, ${clamp255(d.green)}, ${clamp255(d.blue)})`
})

function faderStyle(value: number, max: number) {
  const level = Math.max(0, Math.min(1, Number.isFinite(value) ? value / max : 0))
  return { '--fader-pos': (level * 100).toFixed(2) + '%' }
}

function clamp255(value: number) {
  return Math.max(0, Math.min(255, Math.round(Number(value) || 0)))
}

// Smoke is hold-to-run only, never click-to-toggle.
const smokeHeld = ref(false)
const smokeAvailable = computed(() =>
  show.connected
  && !!show.status?.running
  && !!show.status?.config?.smokeArmed
  && !show.busy,
)
const smokeTip = computed(() => (smokeAvailable.value ? t('console.smokeHint') : t('console.smokeUnavailable')))

function smokePress(event: PointerEvent | KeyboardEvent) {
  if ('pointerId' in event) {
    if (event.button !== 0 || !event.isPrimary) return
    ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
  }
  if (!smokeAvailable.value || smokeHeld.value) return
  smokeHeld.value = true
  show.holdSmoke()
}

function smokeRelease() {
  if (!smokeHeld.value) return
  smokeHeld.value = false
  show.releaseSmoke()
}

function onGlobalBlur() {
  smokeRelease()
}

function onVisibilityChange() {
  if (document.hidden) smokeRelease()
}

onMounted(() => {
  window.addEventListener('blur', onGlobalBlur)
  document.addEventListener('visibilitychange', onVisibilityChange)
})

onBeforeUnmount(() => {
  window.removeEventListener('blur', onGlobalBlur)
  document.removeEventListener('visibilitychange', onVisibilityChange)
  if (smokeHeld.value) smokeRelease()
})
</script>
