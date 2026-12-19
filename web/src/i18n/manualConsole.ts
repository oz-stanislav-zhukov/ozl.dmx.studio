import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

const ru = {
  auto: 'Авто', manual: 'Ручной', axes: 'Pan и Tilt под музыку',
  offline: 'Нет связи', stopped: 'Выход остановлен', update: 'Обнови хелпер', other: 'Занято другим',
  none: 'Нет приборов', value: 'Значение', source: 'Управление: {value}',
  sources: { manual: 'Фейдер', level: 'Громкость', bass: 'Низкие', mid: 'Средние', high: 'Высокие', hit: 'Удар' },
}
const en: typeof ru = {
  auto: 'Auto', manual: 'Manual', axes: 'Pan and Tilt to music',
  offline: 'No link', stopped: 'Output stopped', update: 'Update the helper', other: 'Taken by another operator',
  none: 'No fixtures', value: 'Value', source: 'Control: {value}',
  sources: { manual: 'Fader', level: 'Level', bass: 'Bass', mid: 'Mid', high: 'High', hit: 'Hits' },
}
export function useManualConsoleStrings() {
  const { locale } = useI18n({ useScope: 'global' })
  return computed(() => locale.value.startsWith('ru') ? ru : en)
}
