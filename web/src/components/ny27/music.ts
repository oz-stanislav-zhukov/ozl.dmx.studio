import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

export const players = ['vk', 'tidal'] as const
export type Player = typeof players[number]
export const preferred = ref<Player>(localStorage.getItem('ozldmx.music') === 'tidal' ? 'tidal' : 'vk')
export function choose(player: Player) {
  preferred.value = player
  try { localStorage.setItem('ozldmx.music', player) } catch { /* session only */ }
}
type State = 'ready' | 'failed' | 'close' | `failed-${number}`
export type Source = Player | 'engine'
export type Hit = {title:string; artist:string; time:string; source:Source; link?:string; ref?:string; ticket?:string; service?:string; score:number}
export type Job = { state:string; progress:number; imported?:boolean }
export type Results = { rows?:Hit[]; error?:string }
interface MusicBridge {
  action(op:'search',id:Source,q:string):Promise<Results>
  action(op:'cancel',id:Source):Promise<void>
  action(op:'send'|'poll',id:'engine',ticket:string):Promise<Job>
  action(op:'track',id:Player,key:string):Promise<void>
  action(op:'console'):Promise<void>
  action(op: 'open' | 'browser' | 'clear' | 'resize' | 'close', id?: Player, query?: string, rect?: object): Promise<void>
  onState(cb: (state: State) => void): () => void
}
export const music = (window as Window & { ozlMusic?: MusicBridge }).ozlMusic

const ru = {
  engine:'Numark', all:'Все', empty:'Совпадений нет', partial:'Проверена часть плейлистов', login:'Войдите и подключите сервис',
  send:'Отправить на Numark', busy:'Поиск…', queued:'В очереди', downloading:'Загрузка', analyzing:'Анализ', importing:'Импорт',
  done:'Готово на Numark', saved:'Загружено без подтверждения импорта', error:'Ошибка · повторить', unknown:'Проверить статус',
  open:'Открыть трек', webOnly:'Для отправки нужна версия из плейлиста EngineX', noData:'Сервис не вернул треки',
  apps: 'Приложения', vk: 'VK Музыка', tidal: 'TIDAL', signIn: 'Войти', clear: 'Сбросить вход',
  confirm: 'Подтвердить сброс', cleared: 'Данные входа на этом ПК удалены',
  search: 'Найти', placeholder: 'Артист или название трека', browser: 'Открыть в браузере',
  retry: 'Повторить', failed: 'Сервис недоступен в Studio', loading: 'Открываем сервис…',
  primary: 'Основной поиск', about: 'Вход сохраняется в Studio отдельно для каждого сервиса.',
  hint: 'Поиск трека', title: 'Заказы NY27', close: 'Закрыть', clearQuery: 'Очистить поиск',
}
const en: typeof ru = {
  engine:'Numark', all:'All', empty:'No matches', partial:'Some playlists were skipped', login:'Sign in and connect a service',
  send:'Send to Numark', busy:'Searching…', queued:'Queued', downloading:'Downloading', analyzing:'Analyzing', importing:'Importing',
  done:'Ready on Numark', saved:'Downloaded, import unconfirmed', error:'Error · retry', unknown:'Check status',
  open:'Open track', webOnly:'Sending requires a version from an EngineX playlist', noData:'No tracks returned by service',
  apps: 'Apps', vk: 'VK Music', tidal: 'TIDAL', signIn: 'Sign in', clear: 'Clear sign-in',
  confirm: 'Confirm reset', cleared: 'Local sign-in data cleared',
  search: 'Search', placeholder: 'Artist or track title', browser: 'Open in browser',
  retry: 'Retry', failed: 'Service unavailable in Studio', loading: 'Opening service…',
  primary: 'Default search', about: 'Studio keeps a separate sign-in session for each service.',
  hint: 'Track search', title: 'NY27 requests', close: 'Close', clearQuery: 'Clear search',
}
export function useMusicCopy() {
  const { locale } = useI18n()
  return computed(() => locale.value === 'ru' ? ru : en)
}
