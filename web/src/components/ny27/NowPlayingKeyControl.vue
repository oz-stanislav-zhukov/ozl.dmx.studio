<template>
  <details v-if="api" class="ny27-publisher-key">
    <summary v-ui-interaction>{{ copy.title }}</summary>
    <div class="ny27-publisher-key__body">
      <p id="ny27-publisher-key-hint">{{ copy.hint }}</p>
      <form @submit.prevent="save">
        <label class="ny27-publisher-key__label" for="ny27-publisher-key">{{ copy.field }}</label>
        <div class="ny27-publisher-key__row">
          <span class="ui-input-field">
            <input
              id="ny27-publisher-key"
              ref="field"
              type="password"
              class="ui-input"
              maxlength="160"
              autocomplete="off"
              autocapitalize="none"
              spellcheck="false"
              :disabled="!report?.available || !!working"
              :aria-invalid="invalid || undefined"
              aria-describedby="ny27-publisher-key-hint ny27-publisher-key-status"
              @input="inspect"
              @paste="paste"
            />
          </span>
          <UIButton type="submit" variant="primary" :busy="working === 'save'" :disabled="!valid || !report?.available || !!working">
            {{ copy.save }}
          </UIButton>
        </div>
      </form>
      <p>{{ copy.pauseNote }}</p>
      <p id="ny27-publisher-key-status" role="status" :data-key-state="report?.code">{{ status }}</p>
      <UIButton v-if="report?.saved" variant="quiet" :busy="working === 'clear'" :disabled="!!working" @click="clear">
        {{ copy.clear }}
      </UIButton>
    </div>
  </details>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import UIButton from '../../shared/ui/UIButton.vue'
import './NowPlayingKeyControl.scss'

type Code = 'idle' | 'saved' | 'removed' | 'environment' | 'invalid-key' | 'storage-unavailable' | 'storage-error' |
  'pause-unconfirmed' | 'restart-required' | 'busy'
type KeyReport = { saved: boolean; available: boolean; code: Code }
type KeyControl = {
  get(): Promise<KeyReport>
  save(key: string): Promise<KeyReport>
  clear(): Promise<KeyReport>
}
const controls = (window as Window & { ozlNy27PublisherKey?: KeyControl }).ozlNy27PublisherKey
const api = controls && typeof controls.get === 'function' && typeof controls.save === 'function' &&
  typeof controls.clear === 'function' ? controls : null
const emit = defineEmits<{ changed: [] }>()
const { locale } = useI18n()
const text = {
  ru: {
    title: 'Ключ публикации NY27',
    field: 'Ключ публикации',
    hint: 'Вставь отдельный ключ, настроенный на сервере NY27. Ключи админки заявок и OBS сюда не подходят.',
    pauseNote: 'При замене или удалении ключа выключаются и «Сейчас играет», и публичная история. Новый ключ применяется после перезапуска Studio.',
    save: 'Сохранить ключ',
    clear: 'Удалить с этого ПК',
    loading: 'Проверяем защищённое хранилище…',
    working: 'Обновляем локальный ключ…',
    idle: 'На этом ПК ключ публикации не сохранён.',
    saved: 'Ключ сохранён на этом ПК. Его примет или отклонит NY27 при первой отправке.',
    removed: 'Ключ удалён с этого ПК. Публикация выключена.',
    environment: 'Ключ подан только для этого запуска. Он не сохранён здесь.',
    'invalid-key': 'Ключ должен содержать от 43 до 128 латинских букв, цифр, знаков «_» или «-».',
    'storage-unavailable': 'Защищённое хранилище Windows недоступно.',
    'storage-error': 'Не удалось изменить защищённое хранилище Windows.',
    'pause-unconfirmed': 'Studio не подтвердила остановку публикации. Ключ не изменён.',
    'restart-required': 'Ключ сохранён. Перезапусти Studio, затем включи публикацию.',
    busy: 'Предыдущее действие ещё выполняется.',
  },
  en: {
    title: 'NY27 publishing key',
    field: 'Publishing key',
    hint: 'Paste the separate key provisioned on the NY27 server. The requests admin and OBS keys do not work here.',
    pauseNote: 'Changing or removing the key turns off both Now playing and public history. Restart Studio to use a new key.',
    save: 'Save key',
    clear: 'Remove from this PC',
    loading: 'Checking protected storage…',
    working: 'Updating the local key…',
    idle: 'No publishing key is saved on this PC.',
    saved: 'The key is saved on this PC. NY27 will accept or reject it on the first update.',
    removed: 'The key was removed from this PC. Publishing is off.',
    environment: 'A key was supplied for this launch only. It is not saved here.',
    'invalid-key': 'Use a publishing key with 43 to 128 ASCII letters, digits, underscores or hyphens.',
    'storage-unavailable': 'Windows protected storage is unavailable.',
    'storage-error': 'Could not change Windows protected storage.',
    'pause-unconfirmed': 'Studio could not confirm publishing was stopped. The key was not changed.',
    'restart-required': 'The key is saved. Restart Studio, then turn publishing on.',
    busy: 'An earlier action is still running.',
  },
} as const
const copy = computed(() => text[locale.value === 'en' ? 'en' : 'ru'])
const field = ref<HTMLInputElement>()
const valid = ref(false)
const invalid = ref(false)
const working = ref<'save' | 'clear' | null>(null)
const report = ref<KeyReport>()
let mounted = true

const status = computed(() => {
  if (working.value) return copy.value.working
  if (invalid.value) return copy.value['invalid-key']
  return copy.value[report.value?.code ?? 'loading']
})
function check(raw: string) {
  const value = raw.trim()
  return value.length >= 43 && value.length <= 128 && !/[^A-Za-z0-9_-]/.test(value) ? value : null
}
function inspect() {
  const value = field.value?.value ?? ''
  valid.value = check(value) !== null
  invalid.value = !!value.trim() && !valid.value
}
function paste(event: ClipboardEvent) {
  const input = field.value
  if (!input || input.disabled || !event.clipboardData) return
  event.preventDefault()
  const raw = event.clipboardData.getData('text/plain')
  const key = raw.length <= 4096 ? check(raw) : null
  input.value = key ?? ''
  valid.value = key !== null
  invalid.value = !!raw.trim() && !valid.value
}
function wipe() {
  if (field.value) field.value.value = ''
  valid.value = invalid.value = false
}
function fail() {
  report.value = { saved: report.value?.saved ?? false, available: report.value?.available ?? false, code: 'storage-error' }
}
async function save() {
  const key = check(field.value?.value ?? '')
  if (!api || !key || !report.value?.available || working.value) return
  wipe()
  working.value = 'save'
  try {
    const value = await api.save(key)
    if (mounted) {
      report.value = value
      emit('changed')
    }
  } catch { if (mounted) fail() }
  finally { if (mounted) working.value = null }
}
async function clear() {
  if (!api || working.value) return
  wipe()
  working.value = 'clear'
  try {
    const value = await api.clear()
    if (mounted) {
      report.value = value
      emit('changed')
    }
  } catch { if (mounted) fail() }
  finally { if (mounted) working.value = null }
}
onMounted(async () => {
  if (!api) return
  try {
    const value = await api.get()
    if (mounted) report.value = value
  } catch { if (mounted) fail() }
})
onBeforeUnmount(() => { mounted = false; wipe() })
</script>
