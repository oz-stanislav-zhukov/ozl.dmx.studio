import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

const ru = {
  title: 'Активность', empty: 'Пока пусто. Включи трек на деке, через 30 секунд он появится здесь.', off: 'Запись выключена',
  time: 'За пультом', plays: 'Сыграно треков', sets: 'Сетов', longest: 'Самый долгий сет', streak: 'Дней подряд', best: 'рекорд {value}',
  modes: { day: 'По дням', week: 'По неделям', total: 'Накопительно' }, mode: 'Вид графика',
  less: 'Меньше', more: 'Больше', week: 'Неделя с {date}', by: 'К {date}', songs: 'Любимые треки', artists: 'Любимые артисты', recent: 'История', live: 'Играет', older: 'Показать ещё',
  count: (n: number) => n + ' ' + (({ one: 'трек', few: 'трека' } as Record<string, string>)[new Intl.PluralRules('ru').select(n)] ?? 'треков'),
  times: '×{value}', record: 'Записывать, что играю',
  open: 'Публичный профиль', openHint: 'По ссылке все увидят псевдоним, имя, аватар, статистику и историю треков', copy: 'Скопировать ссылку', copied: 'Скопировано', visit: 'Открыть профиль',
}
const en: typeof ru = {
  title: 'Activity', empty: 'Nothing yet. Play a track on a deck and it appears here in 30 seconds.', off: 'Recording is off',
  time: 'At the decks', plays: 'Tracks played', sets: 'Sets', longest: 'Longest set', streak: 'Days in a row', best: 'best {value}',
  modes: { day: 'Daily', week: 'Weekly', total: 'Cumulative' }, mode: 'Chart view',
  less: 'Less', more: 'More', week: 'Week of {date}', by: 'By {date}', songs: 'Favourite tracks', artists: 'Favourite artists', recent: 'History', live: 'Playing', older: 'Show more',
  count: n => n + (n === 1 ? ' track' : ' tracks'),
  times: '×{value}', record: 'Record what I play',
  open: 'Public profile', openHint: 'Anyone with the link sees your nickname, name, avatar, statistics and track history', copy: 'Copy link', copied: 'Copied', visit: 'Open profile',
}
export function useActivityStrings() {
  const { locale } = useI18n({ useScope: 'global' })
  return computed(() => locale.value.startsWith('ru') ? ru : en)
}
