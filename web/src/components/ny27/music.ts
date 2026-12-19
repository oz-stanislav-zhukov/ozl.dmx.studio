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
interface MusicBridge {
  action(op: 'open' | 'browser' | 'clear' | 'resize' | 'close', id?: Player, query?: string, rect?: object): Promise<void>
  onState(cb: (state: State) => void): () => void
}
export const music = (window as Window & { ozlMusic?: MusicBridge }).ozlMusic

const ru = {
  apps: 'Приложения', vk: 'VK Музыка', tidal: 'TIDAL', signIn: 'Войти', clear: 'Сбросить вход',
  confirm: 'Подтвердить сброс', cleared: 'Данные входа на этом ПК удалены',
  search: 'Найти', placeholder: 'Артист или название трека', browser: 'Открыть в браузере',
  retry: 'Повторить', failed: 'Сервис недоступен в Studio', loading: 'Открываем сервис…',
  primary: 'Основной поиск', about: 'Вход сохраняется в Studio отдельно для каждого сервиса.',
  hint: 'Поиск трека', title: 'Заказы NY27', close: 'Закрыть', clearQuery: 'Очистить поиск',
}
const en: typeof ru = {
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
