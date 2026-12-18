import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { ManualDmxOptic, ManualDmxOpticState } from '../components/fixtures/manualDmxOptics'

type Copy = {
  names: Record<ManualDmxOptic, string>
  states: Record<Exclude<ManualDmxOpticState, 'protected'>, { label: string; hint: string }>
  pending: string
}

const en: Copy = {
  names: {
    laserRed1: 'Red laser 1',
    laserRed2: 'Red laser 2',
    laserGreen1: 'Green laser 1',
    laserGreen2: 'Green laser 2',
    yellowStrobe: 'Yellow strobe speed',
  },
  states: {
    'mode-unknown': {
      label: 'Mode unconfirmed',
      hint: 'The active mode is unconfirmed. This channel is protected.',
    },
    'auto-no-frame': {
      label: 'No frame',
      hint: 'Studio Auto keeps this effect off, but no current DMX byte was received.',
    },
    'auto-off': {
      label: 'Off in Studio Auto',
      hint: 'Studio Auto holds this effect off, regardless of the saved effect setting. The current calculated DMX byte is 0.',
    },
    'auto-conflict': {
      label: 'Frame mismatch',
      hint: 'This effect is supposed to be off in Studio Auto, but the current DMX byte is nonzero.',
    },
  },
  pending: 'The Studio Auto change is not applied. This panel shows the current mode.',
}

const ru: Copy = {
  names: {
    laserRed1: 'Красный лазер 1',
    laserRed2: 'Красный лазер 2',
    laserGreen1: 'Зелёный лазер 1',
    laserGreen2: 'Зелёный лазер 2',
    yellowStrobe: 'Скорость жёлтого строба',
  },
  states: {
    'mode-unknown': {
      label: 'Режим не подтверждён',
      hint: 'Текущий режим не подтверждён. Канал остаётся защищённым.',
    },
    'auto-no-frame': {
      label: 'Нет кадра',
      hint: 'Автоуправление Студии держит эффект выключенным, но текущее значение DMX не получено.',
    },
    'auto-off': {
      label: 'Выключен Студией',
      hint: 'Автоуправление Студии держит эффект выключенным даже при сохранённом разрешении. В текущем кадре DMX стоит 0.',
    },
    'auto-conflict': {
      label: 'Кадр не совпадает',
      hint: 'Автоуправление Студии должно держать эффект выключенным, но значение в текущем кадре DMX ненулевое.',
    },
  },
  pending: 'Смена режима Студии ещё не применена. Здесь показан текущий режим.',
}

export function useManualOpticsStrings() {
  const { locale } = useI18n()
  return computed(() => locale.value === 'ru' ? ru : en)
}
