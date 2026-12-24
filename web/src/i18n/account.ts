import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

const ru = {
  title: 'Аккаунт', intro: 'Настройки, шоу и ключи на всех твоих компах.',
  tabs: { login: 'Вход', register: 'Регистрация', recover: 'Забыл пароль' },
  login: 'Логин', password: 'Пароль', newPassword: 'Новый пароль', oldPassword: 'Старый пароль', invite: 'Код приглашения', recovery: 'Код восстановления',
  submit: { login: 'Войти', register: 'Создать аккаунт', recover: 'Сменить пароль и войти' },
  loginHint: 'Латиница и цифры', passwordHint: 'От 8 символов',
  code: { title: 'Код восстановления', text: 'Запиши его. Если забудешь пароль, без этого кода ключи и настройки из сети не открыть.', copy: 'Скопировать', copied: 'Скопировано', done: 'Записал' },
  nick: 'Псевдоним', name: 'Имя', avatar: 'Выбрать аватар', dropAvatar: 'Убрать аватар', save: 'Сохранить',
  upload: 'Сохранить в сеть', download: 'Загрузить из сети', undo: 'Вернуть как было', undoHint: 'Настройки до последней загрузки, {time}',
  empty: 'В сети пока ничего нет', latest: 'В сети: {time}, {device}', uploaded: 'Сохранено в сеть', versions: 'Прошлые версии', load: 'Загрузить',
  confirm: {
    newer: 'Заменить версию в сети от {time}, {device}? Она останется в списке прошлых версий.', overwrite: 'Заменить',
    load: 'Загрузить версию {time}, {device}? Текущие настройки можно будет вернуть. Шоу ляжет в черновик.', undo: 'Вернуть настройки, которые были до загрузки?', cancel: 'Отмена',
  },
  ssh: { title: 'Пароль от SSH-ключа', text: 'Ключ от Numark загружен, но закрыт паролем. Введи его один раз на этом компе.', open: 'Открыть' },
  stageSound: { on: 'Звук на сайт: включено', off: 'Звук на сайт: выключено', hint: 'Пока включено, музыка с пульта идёт на 3D сцену сайта вместе со светом, только когда кто-то слушает. Качество в Настройки > NY27.' },
  stageLight: { on: 'Свет на сайт: включено', off: 'Свет на сайт: выключено', hint: 'Пока включено и выход DMX запущен, 3D сцена на сайте показывает настоящий свет: значения каналов приборов, только когда кто-то смотрит. Нужна включённая отправка на сайт.' },
  share: { on: 'Отправка на сайт включена', off: 'Отправка на сайт выключена', hint: 'С этого компьютера на сайт идут деки, «Сейчас играет», история треков и отметка про свет. Если шлют две Студии, сайт берёт одну, а вторая подхватит, если первая пропала. Пока выключено, история копится на этом компьютере и уйдёт, когда включишь. Поиск треков из заказов работает всегда.' },
  menu: { accounts: 'Аккаунты', player: 'Играет', plays: '{name} играет', light: 'DMX', lights: '{name} управляет светом', lightHint: 'Кто управляет светом. Пока свет запущен, это видно на сайте. Повторный клик снимает галочку.', off: 'запись выключена', add: 'Добавить аккаунт', settings: 'Настройки аккаунта', logout: 'Выйти', hint: 'Треки и «Сейчас играет» идут в профиль того, кто отмечен' },
  devices: 'Устройства', here: 'это', drop: 'Отключить', changePassword: 'Сменить пароль', logout: 'Выйти', passwordChanged: 'Пароль сменён, остальные устройства отключены',
  arrived: {
    title: 'Загружено из сети', locked: 'Осталось ввести пароль от SSH-ключа.', keysFailed: 'Не все ключи удалось поставить.', linkFailed: 'Подключение к Numark не обновилось.',
    show: 'Шоу из сети в черновике', showHint: 'Проверь и нажми «Применить»', showFailed: 'Шоу из сети не подошло',
  },
  errors: {
    offline: 'Нет связи с сервером', server: 'Сервер ответил ошибкой', 'wrong-password': 'Неверный логин или пароль', 'wrong-recovery': 'Неверный логин или код',
    'short-password': 'Пароль от 8 символов', invite: 'Код приглашения не подходит', 'login-taken': 'Такой логин занят', 'invalid-login': 'Логин: от 2 символов, латиница и цифры',
    'invalid-avatar': 'Картинка не подошла', 'rate-limited': 'Слишком много попыток, подожди 10 минут', 'signed-out': 'Это устройство отключено, войди снова',
    storage: 'Система не даёт защищённое хранилище для ключей', damaged: 'Версия не открылась', format: 'Версия сохранена более новой Studio, обнови приложение',
    'wrong-passphrase': 'Пароль не подошёл', 'nick-taken': 'Такой псевдоним у открытого профиля уже есть', 'invalid-handle': 'Для публичного профиля псевдоним нужен латиницей, без пробелов, от 2 символов', 'no-snapshot': 'Этой версии уже нет', failed: 'Не получилось',
  } as Record<string, string>,
}
const en: typeof ru = {
  title: 'Account', intro: 'Settings, show and keys on all your computers.',
  tabs: { login: 'Sign in', register: 'Register', recover: 'Forgot password' },
  login: 'Login', password: 'Password', newPassword: 'New password', oldPassword: 'Old password', invite: 'Invite code', recovery: 'Recovery code',
  submit: { login: 'Sign in', register: 'Create account', recover: 'Change password and sign in' },
  loginHint: 'Latin letters and digits', passwordHint: '8 characters or more',
  code: { title: 'Recovery code', text: 'Write it down. If you forget the password, keys and settings in the cloud cannot be opened without it.', copy: 'Copy', copied: 'Copied', done: 'Written down' },
  nick: 'Nickname', name: 'Name', avatar: 'Choose avatar', dropAvatar: 'Remove avatar', save: 'Save',
  upload: 'Save to cloud', download: 'Load from cloud', undo: 'Put it back', undoHint: 'Settings before the last load, {time}',
  empty: 'Nothing in the cloud yet', latest: 'In the cloud: {time}, {device}', uploaded: 'Saved to cloud', versions: 'Earlier versions', load: 'Load',
  confirm: {
    newer: 'Replace the cloud version of {time}, {device}? It stays in the list of previous versions.', overwrite: 'Replace',
    load: 'Load the version of {time}, {device}? You can put the current settings back. The show goes to the draft.', undo: 'Put back the settings from before the load?', cancel: 'Cancel',
  },
  ssh: { title: 'SSH key password', text: 'The Numark key is loaded but locked with a password. Enter it once on this computer.', open: 'Unlock' },
  stageSound: { on: 'Sound to the site: on', off: 'Sound to the site: off', hint: 'While on, the music from the console goes to the 3D stage on the site with the light, only while somebody listens. Quality in Settings > NY27.' },
  stageLight: { on: 'Light to the site: on', off: 'Light to the site: off', hint: 'While on and the DMX output runs, the 3D stage on the site shows the real light: the fixture channel values, only while somebody watches. Sending to the site must be on.' },
  share: { on: 'Sending to the site is on', off: 'Sending to the site is off', hint: 'This computer sends the decks, Now playing, the track history and the light mark to the site. If two Studios send, the site takes one and the other steps in when the first is gone. While it is off the history is kept on this computer and goes out once you turn it on. Requested tracks are found either way.' },
  menu: { accounts: 'Accounts', player: 'Plays', plays: '{name} plays', light: 'DMX', lights: '{name} runs the light', lightHint: 'Who runs the light. The site shows it while the light is on. Click again to take the mark off.', off: 'recording is off', add: 'Add account', settings: 'Account settings', logout: 'Sign out', hint: 'Tracks and "Now playing" go to the profile of the marked DJ' },
  devices: 'Devices', here: 'this one', drop: 'Disconnect', changePassword: 'Change password', logout: 'Sign out', passwordChanged: 'Password changed, other devices are disconnected',
  arrived: {
    title: 'Loaded from cloud', locked: 'The SSH key password is still needed.', keysFailed: 'Some keys could not be installed.', linkFailed: 'The Numark connection was not updated.',
    show: 'Cloud show is in the draft', showHint: 'Check it and press Apply', showFailed: 'The cloud show does not fit',
  },
  errors: {
    offline: 'No link to the server', server: 'The server returned an error', 'wrong-password': 'Wrong login or password', 'wrong-recovery': 'Wrong login or code',
    'short-password': 'Password needs 8 characters', invite: 'The invite code does not work', 'login-taken': 'This login is taken', 'invalid-login': 'Login: 2 or more latin letters and digits',
    'invalid-avatar': 'This picture does not work', 'rate-limited': 'Too many attempts, wait 10 minutes', 'signed-out': 'This device was disconnected, sign in again',
    storage: 'The system offers no protected storage for keys', damaged: 'The version could not be opened', format: 'Saved by a newer Studio, update the app',
    'wrong-passphrase': 'Wrong password', 'nick-taken': 'Another public profile has this nickname', 'invalid-handle': 'A public profile needs a nickname in latin letters, no spaces, 2 or more', 'no-snapshot': 'This version is gone', failed: 'Did not work',
  },
}
export function useAccountStrings() {
  const { locale } = useI18n({ useScope: 'global' })
  return computed(() => locale.value.startsWith('ru') ? ru : en)
}
export const errorText = (copy: typeof ru, error: unknown) =>
  copy.errors[(error as { code?: string })?.code ?? ''] ?? copy.errors.failed
export const fill = (text: string, values: Record<string, string>) => text.replace(/\{(\w+)\}/g, (_, key) => values[key] ?? '')
export const stamp = (time: number, locale: string) =>
  new Date(time).toLocaleString(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
