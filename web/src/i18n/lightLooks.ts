import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

const ru = {
  title: 'Режимы света', subtitle: 'Меняется сразу на приборах', none: 'Для этого прибора настроек нет', sense: 'Сейчас: {value}',
  offline: 'Нет связи с контроллером', unsupported: 'Обнови хелпер на контроллере',
  reset: 'Сбросить всё', back: 'Вернуть {value}', now: 'Играет сейчас',
  units: { s: 'с', ms: 'мс', hz: '/с', 'dmx/s': '/с', n: '×', Hz: 'Гц', beat: 'бит' } as Record<string, string>,
  devices: { mode: 'Когда включать', spider: 'Паук', bek: 'BEKBOES' } as Record<string, string>,
  groups: {
    'mode.calm': 'Спокойно, если', 'mode.build': 'Нарастание, если', 'mode.drop': 'Дроп, если', 'mode.band': 'Частоты',
    'spider.calm': 'Спокойно: волна 1', 'spider.wave': 'Спокойно: волна 2', 'spider.groove': 'Грув',
    'spider.drive': 'Драйв: строб', 'spider.move': 'Ноги', 'spider.light': 'Общая яркость',
    'bek.color': 'Цвет', 'bek.pan': 'Повороты', 'bek.head': 'Вращение головы', 'bek.panel': 'Вращение полуголов',
    'bek.spin': 'Смена вращения', 'bek.kick': 'Вращать как на дропе, если', 'bek.light': 'Общая яркость',
  } as Record<string, string>,
  rows: {
    'mode.calm.quiet': 'Место тише', 'mode.calm.bass': 'Бас ниже', 'mode.calm.voice': 'Бас к голосу ниже',
    'mode.build.rise': 'Громкость растёт на', 'mode.build.beats': 'Растёт дольше', 'mode.build.level': 'Громкость выше', 'mode.build.max': 'Не дольше',
    'mode.drop.loud': 'Место громче', 'mode.drop.kick': 'Бас в ударе от', 'mode.drop.hits': 'Ударов подряд', 'mode.drop.bass': 'Бас серии от', 'mode.drop.level': 'Громкость серии от',
    'mode.drop.hold': 'Держать', 'mode.drop.miss': 'Выйти без ударов', 'mode.drop.rest': 'Пауза до нового',
    'mode.band.bassFrom': 'Бас от', 'mode.band.bassTo': 'Бас до', 'mode.band.midTo': 'Голос до',
    low: 'Гаснет до', high: 'Горит до', sharp: 'Узость', speed: 'Скорость', cycles: 'Проходов', match: 'Цвет в цвет',
    'spider.groove.low': 'Основа', music: 'От музыки', hit: 'От удара',
    'spider.drive.low': 'Слабые диоды', gap: 'Пауза от', min: 'Вспышка от', max: 'Вспышка до', fade: 'Затухание',
    reach: 'Размах', calmReach: 'Размах спокойно', calmTime: 'Ход спокойно',
    calm: 'Спокойно', build: 'Нарастание', drop: 'Дроп', 'spider.light.drive': 'Драйв', 'bek.light.drive': 'Драйв',
    strobeLow: 'Между вспышками', 'bek.color.fade': 'Перелив', hold: 'Держать цвет', 'bek.color.gap': 'На драйве не чаще', white: 'Белый через',
    waitMin: 'Пауза от', waitMax: 'Пауза до', stepMin: 'Шаг от', stepMax: 'Шаг до', from: 'Край слева', to: 'Край справа',
    holdMin: 'Держать от', holdMax: 'Держать до', reverse: 'Смена стороны', dropReverse: 'Смена на дропе', vary: 'Разброс скорости', lag: 'Реакция до',
    'bek.kick.hits': 'Бочек подряд', 'bek.kick.tail': 'Бас спадает на', 'bek.kick.miss': 'Сбросить без бочки',
  } as Record<string, string>,
  hints: {
    'mode.calm.quiet': 'Это место трека тише остальных: 0% самое тихое, 100% самое громкое',
    'mode.calm.voice': 'Голос громче баса. 50%: бас вдвое слабее голоса',
    'mode.build.rise': 'Насколько сейчас громче, чем в среднем за последние секунды',
    'mode.drop.loud': 'Громкое место трека: здесь дроп включается от пары ударов',
    'mode.drop.hits': 'Столько сильных ударов подряд включают дроп в любом месте трека',
    'bek.spin.lag': 'За сколько скорость меняется, когда начался или кончился дроп. 0: сразу',
    'bek.spin.vary': 'Случайная разница скорости при каждой смене. 0: ровно как на ползунке',
    'bek.kick.hits': 'Пока столько бочек не набралось, крутит как на нарастании. 0: не проверять',
    'bek.kick.tail': 'Бочка спадает между ударами, длинный бас тянется. Метка показывает последний удар',
    'bek.kick.miss': 'Сколько ждать следующую бочку. 16: не проверять',
  } as Record<string, string>,
}
const en: typeof ru = {
  title: 'Light looks', subtitle: 'Changes apply to the fixtures at once', none: 'No settings for this fixture', sense: 'Now: {value}',
  offline: 'No link to the controller', unsupported: 'Update the controller helper',
  reset: 'Reset all', back: 'Back to {value}', now: 'Playing now',
  units: { s: 's', ms: 'ms', hz: '/s', 'dmx/s': '/s', n: '×', Hz: 'Hz', beat: 'beats' },
  devices: { mode: 'When to switch', spider: 'Spider', bek: 'BEKBOES' },
  groups: {
    'mode.calm': 'Calm when', 'mode.build': 'Build when', 'mode.drop': 'Drop when', 'mode.band': 'Frequencies',
    'spider.calm': 'Calm: wave 1', 'spider.wave': 'Calm: wave 2', 'spider.groove': 'Groove',
    'spider.drive': 'Drive: strobe', 'spider.move': 'Legs', 'spider.light': 'Overall level',
    'bek.color': 'Colour', 'bek.pan': 'Turns', 'bek.head': 'Head rotation', 'bek.panel': 'Half-head rotation',
    'bek.spin': 'Rotation changes', 'bek.kick': 'Spin as a drop when', 'bek.light': 'Overall level',
  },
  rows: {
    'mode.calm.quiet': 'Place quieter than', 'mode.calm.bass': 'Bass below', 'mode.calm.voice': 'Bass to voice below',
    'mode.build.rise': 'Level rises by', 'mode.build.beats': 'Rises for', 'mode.build.level': 'Level above', 'mode.build.max': 'No longer than',
    'mode.drop.loud': 'Place louder than', 'mode.drop.kick': 'Hit bass from', 'mode.drop.hits': 'Hits in a row', 'mode.drop.bass': 'Run bass from', 'mode.drop.level': 'Run level from',
    'mode.drop.hold': 'Hold', 'mode.drop.miss': 'Leave without hits', 'mode.drop.rest': 'Rest before next',
    'mode.band.bassFrom': 'Bass from', 'mode.band.bassTo': 'Bass to', 'mode.band.midTo': 'Voice to',
    low: 'Dims to', high: 'Peaks at', sharp: 'Sharpness', speed: 'Speed', cycles: 'Passes', match: 'Colour match',
    'spider.groove.low': 'Base', music: 'From music', hit: 'From hits',
    'spider.drive.low': 'Weak LEDs', gap: 'Gap from', min: 'Flash from', max: 'Flash to', fade: 'Fade',
    reach: 'Reach', calmReach: 'Calm reach', calmTime: 'Calm travel',
    calm: 'Calm', build: 'Build', drop: 'Drop', 'spider.light.drive': 'Drive', 'bek.light.drive': 'Drive',
    strobeLow: 'Between flashes', 'bek.color.fade': 'Crossfade', hold: 'Hold colour', 'bek.color.gap': 'Drive gap', white: 'White every',
    waitMin: 'Rest from', waitMax: 'Rest to', stepMin: 'Step from', stepMax: 'Step to', from: 'Left edge', to: 'Right edge',
    holdMin: 'Hold from', holdMax: 'Hold to', reverse: 'Reversal', dropReverse: 'Reversal on drop', vary: 'Speed spread', lag: 'React within',
    'bek.kick.hits': 'Kicks in a row', 'bek.kick.tail': 'Bass falls by', 'bek.kick.miss': 'Reset without a kick',
  },
  hints: {
    'mode.calm.quiet': 'This part is quieter than the rest of the track: 0% quietest, 100% loudest',
    'mode.calm.voice': 'Voice louder than bass. 50%: bass is half the voice',
    'mode.build.rise': 'How much louder it is now than the average of the last seconds',
    'mode.drop.loud': 'A loud part of the track: here a couple of hits start the drop',
    'mode.drop.hits': 'This many strong hits in a row start the drop anywhere in the track',
    'bek.spin.lag': 'How soon the speed follows the start or end of a drop. 0: at once',
    'bek.spin.vary': 'Random speed difference at every change. 0: exactly as set',
    'bek.kick.hits': 'Until this many kicks arrive it spins as in a build. 0: no check',
    'bek.kick.tail': 'A kick falls away between hits, a long bass rings on. The mark shows the last hit',
    'bek.kick.miss': 'How long to wait for the next kick. 16: no check',
  },
}

export const lightLooksCopy = (locale: string) => locale.startsWith('ru') ? ru : en
export function useLightLooksStrings() {
  const { locale } = useI18n({ useScope: 'global' })
  return computed(() => lightLooksCopy(locale.value))
}
