<template>
  <Ny27KeyRow
    v-if="api" :title="copy.title" :status="status" :tone="tone" :placeholder="copy.field" :note="copy.pauseNote"
    :saved="report?.saved === true" :available="report?.available === true" :busy="!!working" :inspect="inspect"
    @save="key => run('save', () => api!.save(key))" @clear="run('clear', () => api!.clear())"
  />
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import Ny27KeyRow from './Ny27KeyRow.vue'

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
    title: 'Ключ публикации',
    field: 'Вставь ключ публикации',
    pauseNote: 'Публикация выключится. Новый ключ заработает после перезапуска Studio.',
    loading: 'Проверяем…',
    working: 'Сохраняем…',
    idle: 'Нет ключа',
    saved: 'Сохранён',
    removed: 'Удалён',
    environment: 'Только на этот запуск',
    'invalid-key': 'Это не ключ публикации',
    'storage-unavailable': 'Защищённое хранилище Windows недоступно.',
    'storage-error': 'Не удалось изменить защищённое хранилище Windows.',
    'pause-unconfirmed': 'Studio не подтвердила остановку публикации. Ключ не изменён.',
    'restart-required': 'Перезапусти Studio и включи публикацию',
    busy: 'Предыдущее действие ещё выполняется.',
  },
  en: {
    title: 'Publishing key',
    field: 'Paste the publishing key',
    pauseNote: 'Publishing turns off. The new key works after a Studio restart.',
    loading: 'Checking…',
    working: 'Saving…',
    idle: 'No key',
    saved: 'Saved',
    removed: 'Removed',
    environment: 'This launch only',
    'invalid-key': 'This is not a publishing key',
    'storage-unavailable': 'Windows protected storage is unavailable.',
    'storage-error': 'Could not change Windows protected storage.',
    'pause-unconfirmed': 'Studio could not confirm publishing was stopped. The key was not changed.',
    'restart-required': 'Restart Studio, then turn publishing on',
    busy: 'An earlier action is still running.',
  },
} as const
const copy = computed(() => text[locale.value === 'en' ? 'en' : 'ru'])
const working = ref<'save' | 'clear' | null>(null)
const report = ref<KeyReport>()
let mounted = true

const status = computed(() => {
  if (working.value) return copy.value.working
  const value = report.value
  return copy.value[!value ? 'loading' : value.code === 'idle' && value.saved ? 'saved' : value.code]
})
const tone = computed(() => {
  const value = report.value
  if (!value || working.value || value.code === 'removed' || value.code === 'busy') return 'off'
  if (value.code === 'idle') return value.saved ? 'ok' : 'off'
  return value.code === 'saved' || value.code === 'environment' ? 'ok' : 'warn'
})

function inspect(raw: string) {
  const value = raw.trim()
  if (!value) return {}
  return /^[A-Za-z0-9_-]{43,128}$/.test(value) ? { key: value } : { error: copy.value['invalid-key'] }
}
async function run(kind: 'save' | 'clear' | null, call: () => Promise<KeyReport>) {
  if (working.value) return
  working.value = kind
  try {
    const value = await call()
    if (mounted) {
      report.value = value
      if (kind) emit('changed')
    }
  } catch {
    if (mounted) report.value = { saved: report.value?.saved ?? false, available: report.value?.available ?? false, code: 'storage-error' }
  } finally {
    if (mounted) working.value = null
  }
}
onMounted(() => { if (api) void run(null, () => api.get()) })
onBeforeUnmount(() => { mounted = false })
</script>
