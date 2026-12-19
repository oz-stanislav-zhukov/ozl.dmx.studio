<template>
  <div v-if="api" class="settings-group__row ny27-row">
    <div class="settings-group__text">
      <strong>{{ copy.label }}</strong>
      <span class="ny27-row__status" role="status" :data-tone="tone">{{ label }}</span>
    </div>
    <UISwitch
      :model-value="wanted ?? report?.enabled === true" :aria-label="copy.label" :aria-busy="changing"
      :disabled="!report || changing || (!report.configured && !report.enabled) || (report.state === 'settings-error' && !report.enabled)"
      @update:model-value="switchChoice"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import UISwitch from '../../shared/ui/UISwitch.vue'
import './Ny27Rows.scss'

type State = 'not-configured' | 'disabled' | 'waiting' | 'active' | 'unavailable' | 'rejected' | 'settings-error' | 'restart-required'
type Report = { configured: boolean; enabled: boolean; state: State }
type Reply = { accepted: boolean; report: Report }
type NativeControl = { get(): Promise<Reply>; set(enabled: boolean): Promise<Reply> }

const props = withDefaults(defineProps<{ history?: boolean }>(), { history: false })
const controls = window as Window & {
  ozlNy27NowPlaying?: NativeControl
  ozlNy27History?: NativeControl
}
const api = props.history ? controls.ozlNy27History : controls.ozlNy27NowPlaying
const { locale } = useI18n()
const text = {
  ru: {
    label: 'Трек на сайте',
    check: 'Проверяем…',
    pending: 'Сохраняем…',
    readError: 'Нет связи с локальным мостом.',
    saveError: 'Не удалось изменить настройку.',
    'not-configured': 'Нужен ключ публикации',
    'restart-required': 'Перезапусти Studio',
    disabled: 'Выключено',
    waiting: 'Ждёт деку',
    active: 'Работает',
    unavailable: 'Нет связи с NY27, пробуем снова',
    rejected: 'NY27 не принял ключ публикации',
    'settings-error': 'Не сохранилось, отправка на паузе',
  },
  en: {
    label: 'Track on the site',
    check: 'Checking…',
    pending: 'Saving…',
    readError: 'The local bridge is unavailable.',
    saveError: 'Could not change the setting.',
    'not-configured': 'Needs a publishing key',
    'restart-required': 'Restart Studio',
    disabled: 'Off',
    waiting: 'Waiting for a deck',
    active: 'Working',
    unavailable: 'Could not reach NY27. Studio will retry.',
    rejected: 'NY27 rejected the publishing key',
    'settings-error': 'Could not save the setting. Publishing is paused.',
  },
}
const historyText = {
  ru: {
    label: 'История на сайте',
    disabled: 'Выключено',
    waiting: 'Ждёт деку',
    active: 'Работает',
    readError: 'Нет связи с модулем истории. Проверь версию Studio.',
  },
  en: {
    label: 'History on the site',
    disabled: 'Off',
    waiting: 'Waiting for a deck',
    active: 'Working',
    readError: 'The history service is unavailable. Check your Studio version.',
  },
}
const copy = computed(() => {
  const lang = locale.value === 'ru' ? 'ru' : 'en'
  return props.history ? { ...text[lang], ...historyText[lang] } : text[lang]
})
const report = ref<Report>()
const changing = ref(false)
const wanted = ref<boolean>()
const problem = ref<'read' | 'save'>()
let mounted = true
let timer: number | undefined
let checking = false
let sequence = 0

const label = computed(() => {
  const lang = copy.value
  if (changing.value) return lang.pending
  if (problem.value === 'read') return lang.readError
  if (problem.value === 'save' && report.value?.state !== 'settings-error') return lang.saveError
  return report.value ? lang[report.value.state] : lang.check
})

const tone = computed(() => {
  const state = report.value?.state
  if (problem.value) return 'warn'
  if (changing.value || !state || state === 'disabled' || state === 'not-configured') return 'off'
  return state === 'active' || state === 'waiting' ? 'ok' : 'warn'
})

async function refresh() {
  if (!api || !mounted || checking || changing.value || document.visibilityState === 'hidden') return
  checking = true
  const id = ++sequence
  try {
    const value = await api.get()
    if (mounted && id === sequence) {
      report.value = value.report
      if (problem.value === 'read') problem.value = undefined
    }
  } catch {
    if (mounted && id === sequence) {
      problem.value = 'read'
      if (props.history) report.value = undefined
    }
  } finally {
    checking = false
  }
}

async function switchChoice() {
  if (!api || !report.value || changing.value) return
  const desired = !report.value.enabled
  changing.value = true
  wanted.value = desired
  problem.value = undefined
  ++sequence
  try {
    const value = await api.set(desired)
    if (mounted) {
      report.value = value.report
      if (!value.accepted) problem.value = 'save'
    }
  } catch {
    if (mounted) problem.value = 'save'
  } finally {
    if (mounted) {
      changing.value = false
      wanted.value = undefined
    }
  }
}

onMounted(() => {
  if (!api) return
  void refresh()
  timer = window.setInterval(refresh, 2200)
  document.addEventListener('visibilitychange', refresh)
})
defineExpose({ refresh })
onBeforeUnmount(() => {
  mounted = false
  if (timer !== undefined) window.clearInterval(timer)
  document.removeEventListener('visibilitychange', refresh)
})
</script>
