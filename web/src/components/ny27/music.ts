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
export type Hit = {title:string; artist:string; time:string; source:Source; fileRequired?:boolean; link?:string; ref?:string; ticket?:string; service?:string; score:number}
export type Job = { state:string; reason?:string; progress:number; imported?:boolean }
export type Results = { rows?:Hit[]; error?:string }
interface MusicBridge {
  action(op:'search',id:Source,q:string):Promise<Results>
  action(op:'cancel',id:Source):Promise<void>
  action(op:'send'|'poll',id:'engine',ticket:string,drive?:string):Promise<Job>
  action(op:'drives'):Promise<string[]>
  action(op:'auth',id:Player):Promise<{ready?:boolean}>
  action(op:'track',id:Player,key:string):Promise<void>
  action(op:'console'):Promise<void>
  action(op: 'open' | 'browser' | 'clear' | 'resize' | 'close', id?: Player, query?: string, rect?: object): Promise<void>
  onState(cb: (state: State) => void): () => void
}
export const music = (window as Window & { ozlMusic?: MusicBridge }).ozlMusic

const ru = {
  ffmpeg:'Не найден FFmpeg', protected:'Защищённый поток', incomplete:'Длительность версии не совпала', stream:'Поток недоступен',
  analysisFailed:'Файл на накопителе. Повторите анализ в EngineX', connected:'Подключено', connect:'Войдите в сервис в настройках → Приложения', drive:'Накопитель Numark',
  noDrive:'Войдите в EngineX и подключите USB или SD', chooseDrive:'Выберите накопитель', choosing:'Выбор файла',
  uploading:'Передача на Numark', file:'Выбрать аудиофайл этой версии и отправить на Numark', size:'Проверьте размер файла и место на накопителе',
  format:'Нужен MP3, FLAC или WAV', expired:'Обновите поиск', checking:'Проверка входа…',
  engine:'Numark', all:'Все', empty:'Совпадений нет', partial:'Проверена часть плейлистов', login:'Войдите и подключите сервис',
  send:'Отправить на Numark', busy:'Поиск…', queued:'В очереди', downloading:'Загрузка', analyzing:'Анализ', importing:'Импорт',
  done:'Готово на Numark', saved:'Загружено без подтверждения импорта', error:'Ошибка · повторить', unknown:'Проверить статус',
  open:'Открыть трек', noData:'Сервис не вернул треки',
  apps: 'Приложения', vk: 'VK Музыка', tidal: 'TIDAL', signIn: 'Войти', clear: 'Сбросить вход',
  confirm: 'Подтвердить сброс', cleared: 'Данные входа на этом ПК удалены',
  search: 'Найти', placeholder: 'Артист или название трека', browser: 'Открыть в браузере',
  retry: 'Повторить', failed: 'Сервис недоступен в Studio', loading: 'Открываем сервис…',
  primary: 'Основной поиск', about: 'Вход сохраняется в Studio отдельно для каждого сервиса.',
  hint: 'Поиск трека', title: 'Заказы NY27', close: 'Закрыть', clearQuery: 'Очистить поиск',
}
const en: typeof ru = {
  ffmpeg:'FFmpeg missing', protected:'Protected stream', incomplete:'Duration mismatch', stream:'Stream unavailable',
  analysisFailed:'File on drive. Retry analysis in EngineX', connected:'Connected', connect:'Sign in via Settings → Apps', drive:'Numark drive',
  noDrive:'Sign in to EngineX and connect USB or SD', chooseDrive:'Choose a drive', choosing:'Selecting file',
  uploading:'Uploading to Numark', file:'Choose the audio file for this version and send to Numark', size:'Check file size and available drive space',
  format:'Select an MP3, FLAC or WAV', expired:'Refresh search', checking:'Checking account…',
  engine:'Numark', all:'All', empty:'No matches', partial:'Some playlists were skipped', login:'Sign in and connect a service',
  send:'Send to Numark', busy:'Searching…', queued:'Queued', downloading:'Downloading', analyzing:'Analyzing', importing:'Importing',
  done:'Ready on Numark', saved:'Downloaded, import unconfirmed', error:'Error · retry', unknown:'Check status',
  open:'Open track', noData:'No tracks returned by service',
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
