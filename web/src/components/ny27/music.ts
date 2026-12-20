import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

export const players = ['vk', 'tidal', 'apple'] as const
export type Player = typeof players[number]
const stored = localStorage.getItem('ozldmx.music') as Player
export const preferred = ref<Player>(players.includes(stored) ? stored : 'vk')
export function choose(player: Player) {
  preferred.value = player
  try { localStorage.setItem('ozldmx.music', player) } catch { /* session only */ }
}
type State = 'ready' | 'failed' | 'close' | `failed-${number}`
export type Source = Player | 'library' | 'engine'
export type Hit = {title:string; artist:string; time:string; source:Source; unavailable?:boolean; link?:string; ref?:string; ticket?:string; service?:string; score:number; analyzed?:boolean; requested?:boolean}
export type Job = { state:string; reason?:string; progress:number; imported?:boolean }
export type Results = { rows?:Hit[]; error?:string }
type ConsoleAccess = { saved?: boolean; connected?: boolean; error?: string }
interface MusicBridge {
  action(op:'library',id:undefined,queries:string[]):Promise<{ ok:boolean; results:Hit[][] }>
  action(op:'console-status'|'console-clear'):Promise<ConsoleAccess>
  action(op:'console-save',id:undefined,code:string):Promise<ConsoleAccess>
  action(op:'search',id:Source,q:string):Promise<Results>
  action(op:'cancel',id:Source):Promise<void>
  action(op:'send'|'poll',id:'engine',ticket:string,drive?:string):Promise<Job>
  action(op:'drives'):Promise<string[]>
  action(op:'auth',id:Player):Promise<{ready?:boolean; error?:string}>
  action(op:'track',id:Player,key:string):Promise<void>
  action(op:'console'):Promise<void>
  action(op: 'open' | 'browser' | 'clear' | 'resize' | 'close', id?: Player, query?: string, rect?: object): Promise<void>
  onState(cb: (state: State) => void): () => void
}
export const music = (window as Window & { ozlMusic?: MusicBridge }).ozlMusic

const ru = {
  onNumark: 'Есть на Numark, проанализирован', onNumarkRaw: 'Есть на Numark, анализа пока нет',
  notConnected: 'Не подключено', offline: 'Нет связи с пультом', consoleOpen: 'Открыть консоль',
  accessCode: 'Код доступа EngineX', accessSave: 'Войти и запомнить',
  accessHint: 'Тот же код, что для входа на страницу EngineX. Studio хранит его зашифрованным на этом ПК и входит сама.',
  accessWrong: 'Код не подошёл', accessLocked: 'Слишком много попыток. Подожди минуту',
  taken: 'Этот трек уже грузит другой DJ',
  apple: 'Apple Music', appleOpen: 'Открыть в Apple Music',
  appleHow: 'Войди в свой аккаунт, потом у трека: ⋯ → Добавить в плейлист',
  storage: 'Не удалось сохранить код в защищённом хранилище Windows.',
  backup:'Не удалось сохранить копию библиотеки. Отправка отменена', ffmpeg:'Не найден FFmpeg', protected:'Защищённый поток', incomplete:'Длительность версии не совпала', stream:'VK не вернул доступную запись', ambiguous:'Не удалось подтвердить выбранную версию',
  analysisFailed:'Файл на накопителе. Повторите анализ в EngineX', connected:'Подключено', connect:'Войдите в сервис в настройках → Приложения', drive:'Накопитель Numark',
  noDrive:'Войдите в EngineX и подключите USB или SD', chooseDrive:'Выберите накопитель',
  uploading:'Передача на Numark', size:'Проверьте размер файла и место на накопителе',
  format:'Нужен MP3, FLAC или WAV', expired:'Обновите поиск', checking:'Проверка входа…',
  library:'Numark', engine:'Стриминг Numark', all:'Все', empty:'Совпадений нет', partial:'Проверена часть плейлистов', login:'Войдите и подключите сервис',
  send:'Отправить на Numark', busy:'Поиск…', queued:'В очереди', downloading:'Загрузка', analyzing:'Анализ', importing:'Импорт',
  done:'Готово: трек в библиотеке Engine, анализ есть', saved:'Файл на накопителе, папка Wi-Fi Drop / NY27 Requests. В библиотеку Engine не добавлен, анализа нет', error:'Ошибка · повторить', unknown:'Проверить статус',
  open:'Открыть трек', noData:'Сервис не вернул треки',
  apps: 'Приложения', vk: 'VK Музыка', tidal: 'TIDAL', signIn: 'Войти', clear: 'Сбросить вход',
  confirm: 'Подтвердить сброс', cleared: 'Данные входа на этом ПК удалены',
  search: 'Найти', placeholder: 'Артист или название трека', browser: 'Открыть в браузере',
  retry: 'Повторить', failed: 'Сервис недоступен в Studio', loading: 'Открываем сервис…',
  primary: 'Основной поиск', about: 'Вход сохраняется в Studio отдельно для каждого сервиса.',
  hint: 'Поиск трека', title: 'Заказы NY27', close: 'Закрыть', clearQuery: 'Очистить поиск',
}
const en: typeof ru = {
  onNumark: 'On the Numark, analyzed', onNumarkRaw: 'On the Numark, not analyzed yet',
  notConnected: 'Not connected', offline: 'The console is offline', consoleOpen: 'Open console',
  accessCode: 'EngineX access code', accessSave: 'Sign in and remember',
  accessHint: 'The same code as for the EngineX page. Studio keeps it encrypted on this computer and signs in by itself.',
  accessWrong: 'The code was not accepted', accessLocked: 'Too many attempts. Wait a minute',
  taken: 'Another DJ is already loading this track',
  apple: 'Apple Music', appleOpen: 'Open in Apple Music',
  appleHow: 'Sign in to your account, then next to the track: ⋯ → Add to a Playlist',
  storage: 'The code could not be saved in Windows secure storage.',
  backup:'Library backup failed. Upload cancelled', ffmpeg:'FFmpeg missing', protected:'Protected stream', incomplete:'Duration mismatch', stream:'Stream unavailable', ambiguous:'Could not verify selected version',
  analysisFailed:'File on drive. Retry analysis in EngineX', connected:'Connected', connect:'Sign in via Settings → Apps', drive:'Numark drive',
  noDrive:'Sign in to EngineX and connect USB or SD', chooseDrive:'Choose a drive',
  uploading:'Uploading to Numark', size:'Check file size and available drive space',
  format:'Select an MP3, FLAC or WAV', expired:'Refresh search', checking:'Checking account…',
  library:'Numark', engine:'Numark streaming', all:'All', empty:'No matches', partial:'Some playlists were skipped', login:'Sign in and connect a service',
  send:'Send to Numark', busy:'Searching…', queued:'Queued', downloading:'Downloading', analyzing:'Analyzing', importing:'Importing',
  done:'Ready: in the Engine library, analyzed', saved:'The file is on the drive, folder Wi-Fi Drop / NY27 Requests. Not added to the Engine library, not analyzed', error:'Error · retry', unknown:'Check status',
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
