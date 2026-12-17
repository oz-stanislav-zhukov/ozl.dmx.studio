<template>
  <div class="panel panel--console">
    <div class="panel-title">
      <h1>{{ t('console.title') }}</h1>
      <p>{{ t('console.subtitle') }}</p>
    </div>

    <section class="section">
      <div class="section__header"><h2>{{ t('console.master') }}</h2></div>
      <div class="section__body">
        <div class="field-row">
          <span class="field-row__label">{{ t('console.intensity') }}</span>
          <UISlider v-model="draft.intensity" :min="0" :max="255" :step="1" />
          <span class="field-row__value">{{ draft.intensity }}</span>
        </div>
        <div class="field-row">
          <span class="field-row__label">{{ t('console.red') }}</span>
          <UISlider v-model="draft.red" :min="0" :max="255" :step="1" />
          <span class="field-row__value">{{ draft.red }}</span>
        </div>
        <div class="field-row">
          <span class="field-row__label">{{ t('console.green') }}</span>
          <UISlider v-model="draft.green" :min="0" :max="255" :step="1" />
          <span class="field-row__value">{{ draft.green }}</span>
        </div>
        <div class="field-row">
          <span class="field-row__label">{{ t('console.blue') }}</span>
          <UISlider v-model="draft.blue" :min="0" :max="255" :step="1" />
          <span class="field-row__value">
            <span class="color-chip" :style="{ background: colorChip }" />
          </span>
        </div>
        <div class="field-row">
          <span class="field-row__label">{{ t('console.white') }}</span>
          <UISlider v-model="draft.white" :min="0" :max="255" :step="1" />
          <span class="field-row__value">{{ draft.white }}</span>
        </div>
      </div>
    </section>

    <section class="section">
      <div class="section__header"><h2>{{ t('console.movement') }}</h2></div>
      <div class="section__body">
        <div class="field-row">
          <span class="field-row__label">{{ t('console.pan') }}</span>
          <UISlider v-model="draft.pan" :min="0" :max="65535" :step="1" />
          <span class="field-row__value">{{ draft.pan }}</span>
        </div>
        <div class="field-row">
          <span class="field-row__label">{{ t('console.tilt') }}</span>
          <UISlider v-model="draft.tilt" :min="0" :max="65535" :step="1" />
          <span class="field-row__value">{{ draft.tilt }}</span>
        </div>
        <div class="field-row">
          <span class="field-row__label">{{ t('console.width') }}</span>
          <UISlider v-model="draft.width" :min="0" :max="32767" :step="1" />
          <span class="field-row__value">{{ draft.width }}</span>
        </div>
        <div class="field-row">
          <span class="field-row__label">{{ t('console.height') }}</span>
          <UISlider v-model="draft.height" :min="0" :max="32767" :step="1" />
          <span class="field-row__value">{{ draft.height }}</span>
        </div>
      </div>
    </section>

    <section class="section">
      <div class="section__header"><h2>{{ t('console.timing') }}</h2></div>
      <div class="section__body">
        <div class="field-row">
          <span class="field-row__label">{{ t('console.effect') }}</span>
          <UISelect v-model="draft.effect" :options="effectOptions" />
          <span class="field-row__value" />
        </div>
        <div class="field-row">
          <span class="field-row__label">{{ t('console.bpm') }}</span>
          <UIInputNumber v-model="draft.bpm" :min="20" :max="300" :step="1" />
          <span class="field-row__value" />
        </div>
        <div class="field-row">
          <span class="field-row__label">{{ t('console.speed') }}</span>
          <UIInputNumber v-model="draft.speed" :min="1" :max="64" :step="1" />
          <span class="field-row__value" />
        </div>
        <div class="field-row">
          <span class="field-row__label">{{ t('console.phrase') }}</span>
          <UIInputNumber v-model="draft.phraseBeats" :min="0" :max="256" :step="1" />
          <span class="field-row__value" />
        </div>
        <div class="field-row">
          <span class="field-row__label">{{ t('console.followDeck') }}</span>
          <UISwitch v-model="draft.followDeck" />
          <span class="field-row__value" />
        </div>
        <div class="field-row">
          <span class="field-row__label">{{ t('console.midiClock') }}</span>
          <UISwitch v-model="draft.midiClock" />
          <span class="field-row__value" />
        </div>
      </div>
    </section>

    <section class="section">
      <div class="section__header"><h2>{{ t('console.smokeSettings') }}</h2></div>
      <div class="section__body">
        <div class="field-row"><span class="field-row__label">{{t('console.smokeArm')}}</span><UISwitch v-model="draft.smokeArmed" /></div>
        <div class="field-row"><span class="field-row__label">{{t('console.smokeLevel')}}</span><UISlider v-model="draft.smokeLevel" :min="0" :max="255" :step="1"/><span>{{draft.smokeLevel}}</span></div>
        <div class="field-row"><span class="field-row__label">{{t('console.smokeInterval')}}</span><UIInputNumber v-model="draft.smokeInterval" :min="1" :max="3600" :step="1"/></div>
        <div class="field-row"><span class="field-row__label">{{t('console.smokeDuration')}}</span><UIInputNumber v-model="draft.smokeDuration" :min="0" :max="60" :step="0.1"/></div>
      </div>
    </section>

    <!-- Transport Apply/Start/Blackout/Revert live in the global ShowToolbar.
         Only the hold-to-run smoke button stays on the console. -->
    <section class="section">
      <div class="section__header"><h2>{{ t('panels.console') }}</h2></div>
      <div class="section__body transport">
        <button
          type="button"
          class="ui-button smoke-btn"
          :class="{ 'smoke-btn--held': smokeHeld }"
          :disabled="!smokeAvailable"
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
        <span class="transport__spacer" />
        <span v-if="show.dirty" class="transport__dirty">{{ t('console.dirty') }}</span>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import UIIcon from '../../shared/ui/UIIcon.vue'
import UISelect from '../../shared/ui/UISelect.vue'
import UIInputNumber from '../../shared/ui/UIInputNumber.vue'
import UISlider from '../../shared/ui/UISlider.vue'
import UISwitch from '../../shared/ui/UISwitch.vue'
import { useShowStore } from '../../stores/show'

const { t } = useI18n()
const show = useShowStore()
const draft = computed(() => show.draft)
const effectOptions=['Circle','8-Figure','Pan-Tilt Sweep','Static'].map(value=>({value,label:value}))

const colorChip = computed(() => {
  const d = show.draft
  return `rgb(${clamp255(d.red)}, ${clamp255(d.green)}, ${clamp255(d.blue)})`
})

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

<style scoped>
.color-chip { display:inline-block; width:16px; height:16px; border-radius:4px; border:1px solid var(--color-border-strong); }
</style>
