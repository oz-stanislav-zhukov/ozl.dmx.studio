<template>
  <div class="show-program">
    <StudioAutoControl />
    <div class="field-row">
      <span class="field-row__label">{{ t('audio.showStyle') }}</span>
      <UISelect v-model="styleModel" :aria-label="t('audio.showStyle')" :options="styleOptions" :disabled="!showSupported" />
      <span class="field-row__value" />
    </div>
    <div v-if="!autoLocked" class="field-row">
      <span class="field-row__label">{{ t('audio.showPhrase') }}</span>
      <UIInputNumber v-model="phraseModel" :aria-label="t('audio.showPhrase')" :min="4" :max="64" :step="1" :disabled="!showSupported" />
      <span class="field-row__value" />
    </div>
    <div v-if="!auto" class="field-row">
      <span class="field-row__label">{{ t('showProgram.program') }}</span>
      <UISelect v-model="programModel" :options="programOptions" :disabled="locked" :aria-label="t('showProgram.program')" />
      <span v-if="showStage" class="field-row__value" aria-live="polite" v-tippy="{content:stageText,theme:'ozl'}">{{ stageText }}</span>
      <span v-else class="field-row__value" />
    </div>
    <div class="field-row">
      <span class="field-row__label">{{ t('showProgram.accent') }}</span>
      <UISlider
        v-model="accentModel"
        :min="0"
        :max="1"
        :step="0.05"
        :disabled="locked || !auto && program !== 'music'"
        :aria-label="t('showProgram.accent')"
      />
      <span class="field-row__value">{{ accentModel.toFixed(2) }}</span>
    </div>
    <div v-if="!auto" class="field-row">
      <span class="field-row__label">{{ t('showProgram.lasers') }}</span>
      <UISwitch v-model="lasersModel" :disabled="locked" :aria-label="t('showProgram.lasers')" />
      <span class="field-row__value" />
    </div>
    <div class="field-row">
      <span class="field-row__label">{{ t('showProgram.ledStrobe') }}</span>
      <UISwitch v-model="ledStrobeModel" :disabled="locked" :aria-label="t('showProgram.ledStrobe')" />
      <span class="field-row__value" />
    </div>
    <template v-if="!auto">
    <div class="field-row">
      <span class="field-row__label">{{ t('showProgram.yellowStrobe') }}</span>
      <UISwitch v-model="yellowStrobeModel" :disabled="locked" :aria-label="t('showProgram.yellowStrobe')" />
      <span class="field-row__value" />
    </div>
    <div class="field-row">
      <span class="field-row__label">{{ t('showProgram.yellowSpeed', { value: yellowSpeedModel }) }}</span>
      <UISlider
        v-model="yellowSpeedModel"
        :min="0"
        :max="255"
        :step="1"
        :disabled="locked || !yellowStrobeModel"
        :aria-label="t('showProgram.yellowSpeed', { value: yellowSpeedModel })"
      />
      <span class="field-row__value">{{ yellowSpeedModel }}</span>
    </div>
    </template>
    <!-- The RGB strobe: flashes in drop bursts only while this is on. Like
         the LED flash it stays the owner's choice under Studio Auto. -->
    <div class="field-row">
      <span class="field-row__label">{{ t('showProgram.strobe') }}</span>
      <UISwitch v-model="strobeModel" :disabled="locked" :aria-label="t('showProgram.strobe')" />
      <span class="field-row__value" />
    </div>
    <div class="field-row">
      <span class="field-row__label">{{ t('showProgram.strobeSpeed', { value: strobeSpeedModel }) }}</span>
      <UISlider v-model="strobeSpeedModel" :min="0" :max="255" :step="1" :disabled="locked || !strobeModel"
        :aria-label="t('showProgram.strobeSpeed', { value: strobeSpeedModel })" />
      <span class="field-row__value">{{ strobeSpeedModel }}</span>
    </div>
    <p v-if="!auto" class="show-program__note">{{ supported ? t('showProgram.hint') : t('showProgram.unsupported') }}</p>
    <p v-if="armed && !diagnostic.auto" class="show-program__note show-program__note--warn" role="status">{{ t('showProgram.armNote') }}</p>
    <details v-if="supported" class="show-program__diagnostics" :aria-label="local('diagnostics.current')">
      <summary>{{ local('diagnostics.current') }}</summary>
      <p v-if="diagnostic.waitingConfig" class="show-program__note show-program__note--warn" role="status">{{ local('diagnostics.pending') }}</p>
      <dl>
        <div v-for="effect in shownEffects" :key="effect.id">
          <dt>
            {{ t(effectLabels[effect.id]) }}
            <span class="show-program__applied">{{ local(effect.applied === null ? 'diagnostics.unavailable' : effect.applied ? 'diagnostics.appliedOn' : 'diagnostics.appliedOff') }}</span>
          </dt>
          <dd>
            {{ local('diagnostics.' + effect.rule, { sample: effect.sample ?? 0 }) }}
            <span v-if="effect.slots.length && effect.sample !== null" class="show-program__addresses">{{ slotText(effect.slots) }}</span>
          </dd>
        </div>
      </dl>
    </details>
  </div>
</template>

<script setup lang="ts">
import StudioAutoControl from './StudioAutoControl.vue'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import './ShowProgram.scss'
import { autoStyle } from './audioFlow'
import UIInputNumber from '../../shared/ui/UIInputNumber.vue'
import UISelect from '../../shared/ui/UISelect.vue'
import UISlider from '../../shared/ui/UISlider.vue'
import UISwitch from '../../shared/ui/UISwitch.vue'
import { useShowStore } from '../../stores/show'
import { showProgramDiagnostic } from './showProgramDiagnostic'

withDefaults(defineProps<{ showStage?: boolean }>(), { showStage: true })
const diagnosticsMessages = {
  ru: { diagnostics: {
    current: 'На контроллере',
    pending: 'Есть неприменённые правки. Здесь показаны настройки и кадр, подтверждённые контроллером.',
    offline: 'Нет свежих данных контроллера',
    unsupported: 'Мод не сообщает состояние шоу',
    protected: 'Отключено защитой режима Студии',
    manual: 'Автоакценты отключены в ручном режиме',
    phrases: 'Сейчас работает программа по фразам',
    tempo: '«По темпу» не анализирует звук',
    stopped: 'Выход DMX остановлен',
    routeError: 'Контроллер сообщил об ошибке выхода',
    disabled: 'Не включено в применённых настройках',
    zeroSpeed: 'В применённых настройках скорость = 0',
    noMapping: 'В применённом патче нет такого канала',
    noRoute: 'Для этого universe выхода нет',
    paused: 'Активная дека на паузе',
    noAudio: 'Нет свежего аудио с контроллера',
    silent: 'Вход ниже уровня реакции',
    readyLED: 'Готов к музыкальным LED-акцентам; это не аппаратный строб',
    noFrame: 'Кадр DMX ещё не получен',
    frameZero: 'В последнем расчётном кадре: 0; это не исключает короткий акцент между замерами',
    frameNonzero: 'В последнем расчётном кадре: {sample} из 255. Срабатывание прибора не подтверждено',
    appliedOn: 'Включено',
    appliedOff: 'Выключено',
    unavailable: 'Нет данных',
  } },
  en: { diagnostics: {
    current: 'On the controller',
    pending: 'Unapplied edits. This readout uses only the settings and frame reported by the controller.',
    offline: 'No fresh controller status',
    unsupported: 'This helper does not report show status',
    protected: 'Blocked by Studio Auto safeguards',
    manual: 'No musical accents in manual mode',
    phrases: 'The phrase program is active',
    tempo: 'Tempo-only mode does not analyse audio',
    stopped: 'DMX output is stopped',
    routeError: 'The controller reported an output error',
    disabled: 'Not enabled in the applied settings',
    zeroSpeed: 'The applied speed is zero',
    noMapping: 'The applied patch does not map those channels',
    noRoute: 'No output for that universe',
    paused: 'The active deck is paused',
    noAudio: 'No fresh controller audio',
    silent: 'Signal below the reaction threshold',
    readyLED: 'Ready for musical LED accents, not a hardware strobe',
    noFrame: 'No DMX frame reported yet',
    frameZero: 'Last calculated frame: 0. Brief accents can occur between samples',
    frameNonzero: 'Last calculated frame: {sample} of 255. Fixture activity is not confirmed',
    appliedOn: 'On',
    appliedOff: 'Off',
    unavailable: 'Unknown',
  } },
}
const { t } = useI18n({ useScope: 'global' })
const { t: local } = useI18n({ useScope: 'local', messages: diagnosticsMessages })
const show = useShowStore()

// Every control writes the store draft only. No actions are triggered here:
// values reach the helper through the explicit Apply button.
const draft = computed(() => show.draft)
const showSupported = computed(() => show.status?.capabilities?.lightingShow === 1)
const autoLocked = computed(() => show.status?.capabilities?.studioAuto === 1 && show.status.config.studioAuto !== false)
// Studio Auto honors the stored style except 'manual' (helper studioAutoValue),
// so the style stays editable there; the change goes out with Apply.
const styleModel = computed<string>({
  get: () => autoLocked.value ? autoStyle(draft.value.showStyle) : draft.value.showStyle,
  set: value => {
    if (value === 'balanced' || value === 'energetic' || value === 'ambient' || value === 'manual' && !autoLocked.value) {
      draft.value.showStyle = value
    }
  },
})
const phraseModel = computed<number>({
  get: () => draft.value.showPhraseBeats,
  set: value => { if (!autoLocked.value) draft.value.showPhraseBeats = value },
})

const styleOptions = computed(() => [
  ...(autoLocked.value ? [] : [{ value: 'manual', label: t('audio.styleManual') }]),
  { value: 'balanced', label: t('audio.styleBalanced') },
  { value: 'energetic', label: t('audio.styleEnergetic') },
  { value: 'ambient', label: t('audio.styleAmbient') },
])
const supported = computed(() => show.status?.capabilities?.showDirector === 1)
const diagnostic = computed(() => showProgramDiagnostic(show.status, show.connected, show.audioView, show.draft))
const locked = computed(() => !show.connected || !supported.value)
// Under Studio Auto the helper fixes program/lasers/yellow strobe; only the
// accent strength and the LED flash opt-in still act, so only those show.
const auto = computed(() => diagnostic.value.auto)
const shownEffects = computed(() => auto.value
  ? diagnostic.value.effects.filter(effect => effect.id === 'led' || effect.id === 'strobe')
  : diagnostic.value.effects)
const effectLabels = { lasers: 'showProgram.lasers', led: 'showProgram.ledStrobe', yellow: 'showProgram.yellowStrobe', strobe: 'showProgram.strobe' }
function slotText(slots: { universe: number; address: number }[]) {
  const short = slots.slice(0, 8).map(slot => 'U' + slot.universe + ' A' + String(slot.address).padStart(3, '0')).join(' · ')
  return slots.length > 8 ? short + ' +' + (slots.length - 8) : short
}
const program = computed(() => (show.draft.showProgram === 'music' ? 'music' : 'phrases'))

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.max(min, Math.min(max, n))
}

const programModel = computed<string>({
  get: () => diagnostic.value.auto ? 'music' : program.value,
  set: (value) => { if (!locked.value && !auto.value) show.draft.showProgram = value === 'music' ? 'music' : 'phrases' },
})
const accentModel = computed<number>({
  get: () => clampNumber(show.draft.showAccent, 0, 1, 0.6),
  set: (value) => { if (!locked.value) show.draft.showAccent = clampNumber(value, 0, 1, 0.6) },
})
const ownerChoice = new Set(['showLEDStrobe', 'showStrobe'])
function boolModel(key: string) {
  return computed<boolean>({
    get: () => diagnostic.value.auto && !ownerChoice.has(key) ? false : show.draft[key] === true,
    set: (value) => { if (!locked.value && (!auto.value || ownerChoice.has(key))) show.draft[key] = value === true },
  })
}
const lasersModel = boolModel('showLasers')
const ledStrobeModel = boolModel('showLEDStrobe')
const yellowStrobeModel = boolModel('showYellowStrobe')
const yellowSpeedModel = computed<number>({
  get: () => diagnostic.value.auto ? 0 : Math.round(clampNumber(show.draft.showYellowSpeed, 0, 255, 0)),
  set: (value) => { if (!locked.value && !auto.value) show.draft.showYellowSpeed = Math.round(clampNumber(value, 0, 255, 0)) },
})

const strobeModel = boolModel('showStrobe')
const strobeSpeedModel = computed<number>({
  get: () => Math.round(clampNumber(show.draft.showStrobeSpeed, 0, 255, 220)),
  set: (value) => { if (!locked.value) show.draft.showStrobeSpeed = Math.round(clampNumber(value, 0, 255, 220)) },
})

const programOptions = computed(() => [
  { value: 'phrases', label: t('showProgram.programPhrases') },
  { value: 'music', label: t('showProgram.programMusic') },
])

const stageText = computed(() => {
  const stage = diagnostic.value.stage
  if (!supported.value || diagnostic.value.program !== 'music' || typeof stage !== 'string' || !stage) return t('common.na')
  const labels: Record<string, string> = {
    manual: t('audio.modeOff'), beat:t('audio.modeBeat'), waiting:t('status.loading'),
    idle: t('showProgram.stageIdle'),
    break: t('showProgram.stageBreak'),
    groove: t('showProgram.stageGroove'),
    build: t('showProgram.stageBuild'),
    drop: t('showProgram.stageDrop'),
  }
  return labels[stage] ?? t('common.na')
})

// Concise reminder shown only while an effect opt-in is on.
const armed = computed(() => lasersModel.value || ledStrobeModel.value || yellowStrobeModel.value || strobeModel.value)
</script>
