import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

const ru = {
  title: 'Бинды', add: 'Новый бинд', name: 'Бинд {n}', copyName: '{name} копия', edit: 'Настроить', nameLabel: 'Название',
  key: 'Клавиша', noKey: 'Назначить', wait: 'Нажми клавишу…', dropKey: 'Убрать клавишу', keyHint: 'Akai или обычная клавиатура. Esc отменяет',
  modes: { toggle: 'Переключение', hold: 'Зажатие', once: 'Один раз' },
  loop: 'Повторять, пока включён',
  lists: { toggle: ['Когда включил', 'Когда выключил'], hold: ['Когда нажал', 'Когда отпустил'], once: ['Что сделать', ''] },
  mirror: 'Сделать наоборот', mirrorHint: 'Заполнить из первого списка с обратными действиями',
  empty: 'Добавь действие', remove: 'Удалить бинд', duplicate: 'Копия', done: 'Готово', press: 'Нажать',
  steps: { mode: 'Прибор', look: 'Режим света', channel: 'Канал', fader: 'Фейдер', preset: 'Пресет', wait: 'Пауза', play: 'Бинд' },
  hints: {
    mode: 'Авто или Ручной для всего прибора', look: 'Держать один режим света, пока бинд включён', channel: 'Авто, фейдер или источник звука для одного канала',
    fader: 'Плавно сдвинуть фейдер', preset: 'Вернуть запомненные значения прибора', wait: 'Подождать', play: 'Проиграть сценарий другого бинда',
  },
  looks: {
    'spider.calm': 'Волна 1', 'spider.waveSame': 'Волна 2: в одну сторону', 'spider.waveMatch': 'Волна 2: цвет к цвету',
    'spider.wave': 'Волна 2: вперемешку', 'spider.groove': 'Грув', 'spider.drive': 'Строб',
    'bek.calm': 'Спокойно', 'bek.build': 'Нарастание', 'bek.drop': 'Дроп',
  } as Record<string, string>,
  byMusic: 'По музыке', noLook: 'Выключен в шоу', dropLook: 'Вернуть режим по музыке',
  auto: 'Авто', manual: 'Ручной', toggle: 'Переключить',
  from: 'от', to: 'до', now: 'сейчас', over: 'за', sec: 'с', velocity: 'По силе удара', together: 'Не ждать: следующее действие сразу',
  direct: 'Только когда нажал сам: из другого бинда пропускать',
  remember: 'Запомнить как сейчас', remembered: '{n} кан.', partOn: 'включение', partOff: 'выключение',
  up: 'Выше', down: 'Ниже', drop: 'Убрать', none: 'Нет в патче', missingBind: 'Бинд удалён', group: 'Группа: {name}', groupUnnamed: 'без названия',
  errors: {
    offline: 'Нет связи', stopped: 'Выход остановлен', missing: 'Прибор, канал или бинд из сценария не найден',
    failed: 'Прибор не ответил, сценарий не доигран',
  },
}
const en: typeof ru = {
  title: 'Binds', add: 'New bind', name: 'Bind {n}', copyName: '{name} copy', edit: 'Set up', nameLabel: 'Name',
  key: 'Key', noKey: 'Assign', wait: 'Press a key…', dropKey: 'Remove the key', keyHint: 'MIDI keyboard or computer keyboard. Esc cancels',
  modes: { toggle: 'Toggle', hold: 'Hold', once: 'Once' },
  loop: 'Repeat while on',
  lists: { toggle: ['When switched on', 'When switched off'], hold: ['When pressed', 'When released'], once: ['What to do', ''] },
  mirror: 'Make the opposite', mirrorHint: 'Fill from the first list with reversed actions',
  empty: 'Add an action', remove: 'Delete bind', duplicate: 'Copy', done: 'Done', press: 'Press',
  steps: { mode: 'Fixture', look: 'Light look', channel: 'Channel', fader: 'Fader', preset: 'Preset', wait: 'Wait', play: 'Bind' },
  hints: {
    mode: 'Auto or Manual for the whole fixture', look: 'Hold one light look while the bind is on', channel: 'Auto, fader or sound source for one channel',
    fader: 'Slide a fader', preset: 'Bring back stored fixture values', wait: 'Wait', play: 'Play the scenario of another bind',
  },
  looks: {
    'spider.calm': 'Wave 1', 'spider.waveSame': 'Wave 2: one way', 'spider.waveMatch': 'Wave 2: colour to colour',
    'spider.wave': 'Wave 2: mixed', 'spider.groove': 'Groove', 'spider.drive': 'Strobe',
    'bek.calm': 'Calm', 'bek.build': 'Build', 'bek.drop': 'Drop',
  },
  byMusic: 'By the music', noLook: 'Off in the show', dropLook: 'Back to the look of the music',
  auto: 'Auto', manual: 'Manual', toggle: 'Switch over',
  from: 'from', to: 'to', now: 'now', over: 'in', sec: 's', velocity: 'By key velocity', together: 'Do not wait: next action at once',
  direct: 'Only when pressed by you: skip when another bind plays it',
  remember: 'Store current values', remembered: '{n} ch', partOn: 'on', partOff: 'off',
  up: 'Up', down: 'Down', drop: 'Remove', none: 'Not in the patch', missingBind: 'Deleted bind', group: 'Group: {name}', groupUnnamed: 'unnamed',
  errors: {
    offline: 'No link', stopped: 'Output stopped', missing: 'A fixture, channel or bind of the scenario is missing',
    failed: 'The fixture did not answer, scenario stopped',
  },
}
export const lookName = (copy: typeof ru, profile: string, look: string) =>
  copy.looks[(profile === 'BEKBOES DW-8BLL 18CH' ? 'bek.' : 'spider.') + look] ?? look
export function useBindStrings() {
  const { locale } = useI18n({ useScope: 'global' })
  return computed(() => locale.value.startsWith('ru') ? ru : en)
}
