import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

const ru = {
  auto: 'Авто', manual: 'Ручной', axes: 'Pan и Tilt под музыку',
  offline: 'Нет связи', stopped: 'Выход остановлен', update: 'Обнови хелпер', other: 'Занято другим',
  none: 'Нет приборов', value: 'Значение', source: 'Управление: {value}',
  sources: { manual: 'Фейдер', level: 'Громкость', bass: 'Низкие', mid: 'Средние', high: 'Высокие', hit: 'Удар' },
  autoOn: 'Ведёт шоу', autoOff: 'Отдать шоу', key: 'Привязать клавишу', keyWait: 'Нажми клавишу на клавиатуре',
  keyBound: 'Клавиша {note}', keyChange: 'Другая клавиша', keyDrop: 'Отвязать',
  keyZero: 'Отпустил клавишу: падает в 0', keyBack: 'Отпустил клавишу: вернётся, где стоял',
}
const en: typeof ru = {
  auto: 'Auto', manual: 'Manual', axes: 'Pan and Tilt to music',
  offline: 'No link', stopped: 'Output stopped', update: 'Update the helper', other: 'Taken by another operator',
  none: 'No fixtures', value: 'Value', source: 'Control: {value}',
  sources: { manual: 'Fader', level: 'Level', bass: 'Bass', mid: 'Mid', high: 'High', hit: 'Hits' },
  autoOn: 'Driven by the show', autoOff: 'Hand to the show', key: 'Assign a key', keyWait: 'Press a key on the keyboard',
  keyBound: 'Key {note}', keyChange: 'Another key', keyDrop: 'Remove',
  keyZero: 'Key released: drops to 0', keyBack: 'Key released: goes back to where it was',
}
export function useManualConsoleStrings() {
  const { locale } = useI18n({ useScope: 'global' })
  return computed(() => locale.value.startsWith('ru') ? ru : en)
}
