import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

const ru = {
  title: 'Режимы света', subtitle: 'Меняется сразу на приборах',
  offline: 'Нет связи с контроллером', unsupported: 'Обнови хелпер на контроллере',
  reset: 'Сбросить всё', back: 'Вернуть {value}', now: 'Играет сейчас',
  units: { s: 'с', ms: 'мс', hz: '/с', 'dmx/s': '/с', n: '×' } as Record<string, string>,
  devices: { spider: 'Паук', bek: 'BEKBOES' } as Record<string, string>,
  groups: {
    'spider.calm': 'Спокойно: перелив', 'spider.wave': 'Спокойно: волна', 'spider.groove': 'Грув',
    'spider.drive': 'Драйв: строб', 'spider.move': 'Ноги', 'spider.light': 'Общая яркость',
    'bek.color': 'Цвет', 'bek.pan': 'Повороты', 'bek.head': 'Вращение головы', 'bek.panel': 'Вращение полуголов',
    'bek.spin': 'Смена вращения', 'bek.light': 'Общая яркость',
  } as Record<string, string>,
  rows: {
    low: 'Гаснет до', high: 'Горит до', sharp: 'Узость', speed: 'Скорость', cycles: 'Проходов', match: 'Цвет в цвет',
    'spider.groove.low': 'Основа', music: 'От музыки', hit: 'От удара',
    'spider.drive.low': 'Слабые диоды', gap: 'Пауза от', min: 'Вспышка от', max: 'Вспышка до', fade: 'Затухание',
    reach: 'Размах', calmReach: 'Размах спокойно', calmTime: 'Ход спокойно',
    calm: 'Спокойно', build: 'Нарастание', drop: 'Дроп', 'spider.light.drive': 'Драйв', 'bek.light.drive': 'Драйв',
    strobeLow: 'Между вспышками', 'bek.color.fade': 'Перелив', hold: 'Держать цвет', 'bek.color.gap': 'На драйве не чаще', white: 'Белый через',
    waitMin: 'Пауза от', waitMax: 'Пауза до', stepMin: 'Шаг от', stepMax: 'Шаг до', from: 'Край слева', to: 'Край справа',
    holdMin: 'Держать от', holdMax: 'Держать до', reverse: 'Смена стороны',
  } as Record<string, string>,
}
const en: typeof ru = {
  title: 'Light looks', subtitle: 'Changes apply to the fixtures at once',
  offline: 'No link to the controller', unsupported: 'Update the controller helper',
  reset: 'Reset all', back: 'Back to {value}', now: 'Playing now',
  units: { s: 's', ms: 'ms', hz: '/s', 'dmx/s': '/s', n: '×' },
  devices: { spider: 'Spider', bek: 'BEKBOES' },
  groups: {
    'spider.calm': 'Calm: swell', 'spider.wave': 'Calm: wave', 'spider.groove': 'Groove',
    'spider.drive': 'Drive: strobe', 'spider.move': 'Legs', 'spider.light': 'Overall level',
    'bek.color': 'Colour', 'bek.pan': 'Turns', 'bek.head': 'Head rotation', 'bek.panel': 'Half-head rotation',
    'bek.spin': 'Rotation changes', 'bek.light': 'Overall level',
  },
  rows: {
    low: 'Dims to', high: 'Peaks at', sharp: 'Sharpness', speed: 'Speed', cycles: 'Passes', match: 'Colour match',
    'spider.groove.low': 'Base', music: 'From music', hit: 'From hits',
    'spider.drive.low': 'Weak LEDs', gap: 'Gap from', min: 'Flash from', max: 'Flash to', fade: 'Fade',
    reach: 'Reach', calmReach: 'Calm reach', calmTime: 'Calm travel',
    calm: 'Calm', build: 'Build', drop: 'Drop', 'spider.light.drive': 'Drive', 'bek.light.drive': 'Drive',
    strobeLow: 'Between flashes', 'bek.color.fade': 'Crossfade', hold: 'Hold colour', 'bek.color.gap': 'Drive gap', white: 'White every',
    waitMin: 'Rest from', waitMax: 'Rest to', stepMin: 'Step from', stepMax: 'Step to', from: 'Left edge', to: 'Right edge',
    holdMin: 'Hold from', holdMax: 'Hold to', reverse: 'Reversal',
  },
}

export const lightLooksCopy = (locale: string) => locale.startsWith('ru') ? ru : en
export function useLightLooksStrings() {
  const { locale } = useI18n({ useScope: 'global' })
  return computed(() => lightLooksCopy(locale.value))
}
