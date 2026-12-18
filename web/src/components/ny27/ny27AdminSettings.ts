import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

export type AdminKeyCode = 'idle' | 'signed-in' | 'invalid-key' | 'rejected' | 'service-disabled' | 'rate-limited' |
  'unavailable' | 'protocol-error' | 'session-error' | 'storage-error' | 'storage-unavailable' | 'removed' |
  'removed-local' | 'busy'
export type AdminKeyReport = { saved: boolean; available: boolean; code: AdminKeyCode }
export type AdminKeyControl = {
  get: () => Promise<AdminKeyReport>
  save: (key: string) => Promise<AdminKeyReport>
  clear: () => Promise<AdminKeyReport>
}

const messages = {
  ru: {
    title: 'Доступ к NY27',
    description: 'Вход по отдельному ключу в админку заказов NY27.',
    keyLabel: 'Ключ админки заказов',
    keyPlaceholder: 'Вставь ключ из админки NY27',
    keyHint: 'На сайте NY27 открой «Ключ для Studio» и нажми «Копировать ключ». Вставь сюда скопированные 43 символа.',
    input: {
      valid: 'Формат верный. Нажми «Сохранить и войти», чтобы NY27 проверил ключ.',
      source: 'Вставь только ключ из «Ключ для Studio», без ссылки, подписи или Bearer.',
      spacing: 'Внутри ключа есть пробел или перенос строки. Скопируй ключ кнопкой на сайте NY27.',
      characters: 'В ключе лишние символы. Вставь ключ с сайта без кавычек и знака «=».',
      short: 'Ключ вставлен не целиком. Нужны все 43 символа.',
      long: 'Вставлено больше 43 символов. Скопируй только ключ из «Ключ для Studio».',
      encoding: 'Последний символ не подходит. Скопируй ключ заново, не исправляй его вручную.',
    },
    security: 'Ключ защищён Windows и передаётся только на ny27.ozliginus.com.',
    save: 'Сохранить и войти',
    clear: 'Удалить с этого ПК',
    open: 'Открыть админку',
    clearing: 'Удаляем ключ и завершаем вход по нему…',
    saving: 'Проверяем ключ на NY27…',
    loading: 'Проверяем, сохранён ли ключ…',
    saved: 'Ключ сохранён. Studio использует его при открытии админки.',
    keepPassword: 'Обычный вход паролем работает отдельно.',
    idle: 'На этом ПК ключ не сохранён.',
    'signed-in': 'NY27 подтвердил ключ. Он сохранён на этом ПК.',
    'invalid-key': 'Некорректный ключ. Скопируй его целиком из админки.',
    rejected: 'NY27 не принял ключ. Он мог быть заменён или отозван.',
    'service-disabled': 'Вход по ключу на NY27 пока недоступен. Можно войти паролем.',
    'rate-limited': 'Слишком много попыток. Подожди немного и повтори.',
    unavailable: 'Нет связи с NY27. Проверь интернет и попробуй снова.',
    'protocol-error': 'NY27 не подтвердил вход. Можно войти паролем.',
    'session-error': 'Не удалось проверить состояние входа. Закрой Studio и попробуй снова.',
    'storage-error': 'Не удалось изменить защищённое хранилище Windows.',
    'storage-unavailable': 'Защищённое хранилище Windows недоступно. Ключ не будет сохранён.',
    removed: 'Ключ удалён с этого ПК. Вход по нему завершён.',
    'removed-local': 'Ключ и вход удалены с ПК. Подтвердить выход на NY27 не удалось.',
    busy: 'Предыдущее действие ещё выполняется.',
  },
  en: {
    title: 'NY27 access',
    description: 'Sign in to NY27 song requests with a separate admin key.',
    keyLabel: 'Song request admin key',
    keyPlaceholder: 'Paste the key from NY27 admin',
    keyHint: 'On NY27, open Studio key and click Copy key. Paste the 43 characters here.',
    input: {
      valid: 'The format is correct. Click Save and sign in so NY27 can verify the key.',
      source: 'Paste only the Studio key, not a link, label, or Bearer prefix.',
      spacing: 'There is a space or line break inside the key. Use Copy key on NY27.',
      characters: 'The key contains extra characters. Paste it without quotes or an equals sign.',
      short: 'The key is incomplete. All 43 characters are required.',
      long: 'More than 43 characters were pasted. Copy only the Studio key.',
      encoding: 'The last character is not valid. Copy the key again instead of editing it.',
    },
    security: 'Windows protects the key. It is sent only to ny27.ozliginus.com.',
    save: 'Save and sign in',
    clear: 'Remove from this PC',
    open: 'Open admin',
    clearing: 'Removing the key and signing out…',
    saving: 'Checking the key with NY27…',
    loading: 'Checking for a saved key…',
    saved: 'Key saved. Studio uses it when you open NY27 admin.',
    keepPassword: 'Normal password sign-in is separate.',
    idle: 'No key is saved on this PC.',
    'signed-in': 'NY27 accepted the key. It is saved on this PC.',
    'invalid-key': 'Invalid key. Copy the entire key from NY27 admin.',
    rejected: 'NY27 rejected the key. It may have been replaced or revoked.',
    'service-disabled': 'Key sign-in is not available on NY27 yet. You can still use your password.',
    'rate-limited': 'Too many attempts. Wait a moment and try again.',
    unavailable: 'Could not reach NY27. Check your connection and try again.',
    'protocol-error': 'NY27 did not confirm sign-in. You can still use your password.',
    'session-error': 'Could not confirm the sign-in state. Restart Studio and try again.',
    'storage-error': 'Could not update Windows protected storage.',
    'storage-unavailable': 'Windows protected storage is unavailable. The key will not be saved.',
    removed: 'Key removed from this PC. The key-based session was signed out.',
    'removed-local': 'Key and sign-in removed locally. Could not confirm sign-out with NY27.',
    busy: 'An earlier action is still running.',
  },
} as const

export function getNy27AdminControl() {
  const value = (window as Window & { ozlNy27AdminKey?: AdminKeyControl }).ozlNy27AdminKey
  return value && typeof value.get === 'function' && typeof value.save === 'function' && typeof value.clear === 'function'
    ? value
    : null
}

export function useNy27AdminSettingsCopy() {
  const { locale } = useI18n()
  return computed(() => messages[locale.value === 'en' ? 'en' : 'ru'])
}
