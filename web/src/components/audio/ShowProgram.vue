<template>
  <div class="show-program">
    <div class="field-row">
      <span class="field-row__label">{{ t('showProgram.program') }}</span>
      <UISelect v-model="programModel" :options="programOptions" :disabled="!supported" :aria-label="t('showProgram.program')" />
      <span class="field-row__value" aria-live="polite" v-tippy="{content:stageText,theme:'ozl'}">{{ stageText }}</span>
    </div>
    <div class="field-row">
      <span class="field-row__label">{{ t('showProgram.accent') }}</span>
      <UISlider
        v-model="accentModel"
        :min="0"
        :max="1"
        :step="0.05"
        :disabled="!supported || program !== 'music'"
        :aria-label="t('showProgram.accent')"
      />
      <span class="field-row__value">{{ accentModel.toFixed(2) }}</span>
    </div>
    <div class="field-row">
      <span class="field-row__label">{{ t('showProgram.lasers') }}</span>
      <UISwitch v-model="lasersModel" :disabled="!supported" :aria-label="t('showProgram.lasers')" />
      <span class="field-row__value" />
    </div>
    <div class="field-row">
      <span class="field-row__label">{{ t('showProgram.ledStrobe') }}</span>
      <UISwitch v-model="ledStrobeModel" :disabled="!supported" :aria-label="t('showProgram.ledStrobe')" />
      <span class="field-row__value" />
    </div>
    <div class="field-row">
      <span class="field-row__label">{{ t('showProgram.yellowStrobe') }}</span>
      <UISwitch v-model="yellowStrobeModel" :disabled="!supported" :aria-label="t('showProgram.yellowStrobe')" />
      <span class="field-row__value" />
    </div>
    <div class="field-row">
      <span class="field-row__label">{{ t('showProgram.yellowSpeed', { value: yellowSpeedModel }) }}</span>
      <UISlider
        v-model="yellowSpeedModel"
        :min="0"
        :max="255"
        :step="1"
        :disabled="!supported || !yellowStrobeModel"
        :aria-label="t('showProgram.yellowSpeed', { value: yellowSpeedModel })"
      />
      <span class="field-row__value">{{ yellowSpeedModel }}</span>
    </div>
    <p class="show-program__note">{{ supported ? t('showProgram.hint') : t('showProgram.unsupported') }}</p>
    <p v-if="armed" class="show-program__note show-program__note--warn" role="status">{{ t('showProgram.armNote') }}</p>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import UISelect from '../../shared/ui/UISelect.vue'
import UISlider from '../../shared/ui/UISlider.vue'
import UISwitch from '../../shared/ui/UISwitch.vue'
import { useShowStore } from '../../stores/show'

const { t } = useI18n()
const show = useShowStore()

// Every control writes the store draft only. No actions are triggered here:
// values reach the helper through the explicit Apply button.
const supported = computed(() => show.status?.capabilities?.showDirector === 1)
const program = computed(() => (show.draft.showProgram === 'music' ? 'music' : 'phrases'))

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.max(min, Math.min(max, n))
}

const programModel = computed<string>({
  get: () => program.value,
  set: (value) => { show.draft.showProgram = value === 'music' ? 'music' : 'phrases' },
})
const accentModel = computed<number>({
  get: () => clampNumber(show.draft.showAccent, 0, 1, 0.6),
  set: (value) => { show.draft.showAccent = clampNumber(value, 0, 1, 0.6) },
})
function boolModel(key: string) {
  return computed<boolean>({
    get: () => show.draft[key] === true,
    set: (value) => { show.draft[key] = value === true },
  })
}
const lasersModel = boolModel('showLasers')
const ledStrobeModel = boolModel('showLEDStrobe')
const yellowStrobeModel = boolModel('showYellowStrobe')
const yellowSpeedModel = computed<number>({
  get: () => Math.round(clampNumber(show.draft.showYellowSpeed, 0, 255, 0)),
  set: (value) => { show.draft.showYellowSpeed = Math.round(clampNumber(value, 0, 255, 0)) },
})

const programOptions = computed(() => [
  { value: 'phrases', label: t('showProgram.programPhrases') },
  { value: 'music', label: t('showProgram.programMusic') },
])

const stageText = computed(() => {
  const stage = show.status?.showDirector?.stage
  if (!supported.value || program.value !== 'music' || typeof stage !== 'string' || !stage) return t('common.na')
  const labels: Record<string, string> = {
    manual: t('audio.modeOff'), beat:t('audio.modeBeat'), waiting:t('status.loading'),
    idle: t('showProgram.stageIdle'),
    break: t('showProgram.stageBreak'),
    groove: t('showProgram.stageGroove'),
    build: t('showProgram.stageBuild'),
    drop: t('showProgram.stageDrop'),
  }
  return labels[stage] ?? stage
})

// Concise reminder shown only while an effect opt-in is on.
const armed = computed(() => lasersModel.value || ledStrobeModel.value || yellowStrobeModel.value)
</script>

<style scoped>
.show-program__note {
  margin: 6px 2px 0;
  font-size: 12px;
  line-height: 1.35;
  color: var(--color-text-secondary);
}
.show-program__note--warn {
  color: var(--color-warning, var(--color-text-secondary));
}
</style>
