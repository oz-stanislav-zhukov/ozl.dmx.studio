<template>
  <component :is="compact ? 'div' : 'section'" v-if="api" class="ny27-now-playing"
    :class="compact ? 'ny27-now-playing--compact' : 'section'" :aria-labelledby="domId + '-title'">
    <header v-if="!compact" class="section__header">
      <h2 :id="domId + '-title'"><UIIcon :name="history ? 'clock' : 'broadcast'" :size="15" />{{ copy.title }}</h2>
    </header>
    <div class="ny27-now-playing__body" :class="{ section__body: !compact }">
      <div class="ny27-now-playing__row">
        <div>
          <strong :id="domId + '-label'"><span v-if="compact" :id="domId + '-title'" hidden />{{ copy.label }}</strong>
          <p :id="domId + '-description'">{{ copy.description }}</p>
        </div>
        <button
          type="button"
          role="switch"
          class="ny27-now-playing__switch"
          :aria-labelledby="domId + '-label'"
          :aria-describedby="domId + '-description ' + domId + '-status'"
          :aria-checked="report?.enabled === true"
          :aria-busy="changing"
          :disabled="!report || changing || (!report.configured && !report.enabled) ||
            (report.state === 'settings-error' && !report.enabled)"
          @click="switchChoice"
        >
          <span aria-hidden="true" />
        </button>
      </div>
      <p
        :id="domId + '-status'"
        class="ny27-now-playing__status"
        :data-state="report?.state"
        aria-live="polite"
      >
        <span class="ny27-now-playing__dot" aria-hidden="true" />
        {{ label }}
      </p>
      <NowPlayingKeyControl v-if="!history" @changed="refresh" />
    </div>
  </component>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import UIIcon from '../../shared/ui/UIIcon.vue'
import NowPlayingKeyControl from './NowPlayingKeyControl.vue'

type State = 'not-configured' | 'disabled' | 'waiting' | 'active' | 'unavailable' | 'rejected' | 'settings-error' | 'restart-required'
type Report = { configured: boolean; enabled: boolean; state: State }
type Reply = { accepted: boolean; report: Report }
type NativeControl = { get(): Promise<Reply>; set(enabled: boolean): Promise<Reply> }

const props = withDefaults(defineProps<{ history?: boolean; compact?: boolean }>(), { history: false, compact: false })
const domId = props.history ? 'ny27-history' : 'ny27-now-playing'
const controls = window as Window & {
  ozlNy27NowPlaying?: NativeControl
  ozlNy27History?: NativeControl
}
const api = props.history ? controls.ozlNy27History : controls.ozlNy27NowPlaying
const { locale } = useI18n()
const text = {
  ru: {
    title: 'Сейчас играет',
    label: 'Показывать трек на NY27',
    description: 'Название, артист и обложка играющей деки.',
    check: 'Проверяем подключение к Studio…',
    pending: 'Сохраняем настройку…',
    readError: 'Нет связи с локальным мостом.',
    saveError: 'Не удалось изменить настройку.',
    'not-configured': 'На этом ПК ещё не настроен ключ публикации.',
    'restart-required': 'Ключ сохранён. Перезапусти Studio, затем включи публикацию.',
    disabled: 'Выключено. Текущий трек не публикуется.',
    waiting: 'Включено. Ждём свежих данных с играющей деки.',
    active: 'Данные приняты NY27.',
    unavailable: 'Нет связи с NY27. Studio попробует снова.',
    rejected: 'NY27 отклонил обновление. Проверь ключ и включи заново.',
    'settings-error': 'Не удалось сохранить настройку. Отправка приостановлена.',
  },
  en: {
    title: 'Now playing',
    label: 'Show the track on NY27',
    description: 'Title, artist and cover of the playing deck.',
    check: 'Checking the Studio connection…',
    pending: 'Saving your choice…',
    readError: 'The local bridge is unavailable.',
    saveError: 'Could not change the setting.',
    'not-configured': 'No publisher key is configured on this computer.',
    'restart-required': 'The key is saved. Restart Studio, then turn publishing on.',
    disabled: 'Off. Now playing is not being shared.',
    waiting: 'On. Waiting for fresh data from a playing deck.',
    active: 'NY27 accepted the update.',
    unavailable: 'Could not reach NY27. Studio will retry.',
    rejected: 'NY27 rejected the update. Check the key and turn it on again.',
    'settings-error': 'Could not save the setting. Publishing is paused.',
  },
}
const historyText = {
  ru: {
    title: 'История воспроизведения',
    label: 'Публиковать историю на NY27',
    description: 'Сыгранные треки видны всем на сайте. Пишется с момента включения.',
    disabled: 'Выключено. Новые записи не публикуются.',
    waiting: 'Включено. Ждём воспроизведения на деке.',
    active: 'NY27 принял запись истории.',
    readError: 'Нет связи с модулем истории. Проверь версию Studio.',
  },
  en: {
    title: 'Play history',
    label: 'Publish play history on NY27',
    description: 'Played tracks are public on the site. Recording starts when you turn it on.',
    disabled: 'Off. New plays are not being published.',
    waiting: 'On. Waiting for deck playback.',
    active: 'NY27 accepted a history update.',
    readError: 'The history service is unavailable. Check your Studio version.',
  },
}
const copy = computed(() => {
  const lang = locale.value === 'ru' ? 'ru' : 'en'
  return props.history ? { ...text[lang], ...historyText[lang] } : text[lang]
})
const report = ref<Report>()
const changing = ref(false)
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
    if (mounted) changing.value = false
  }
}

onMounted(() => {
  if (!api) return
  void refresh()
  timer = window.setInterval(refresh, 2200)
  document.addEventListener('visibilitychange', refresh)
})
onBeforeUnmount(() => {
  mounted = false
  if (timer !== undefined) window.clearInterval(timer)
  document.removeEventListener('visibilitychange', refresh)
})
</script>

<style scoped lang="scss">
.ny27-now-playing--compact {
  padding: 10px 0;
  border-top: 1px solid var(--color-border-subtle);

  .ny27-now-playing__body { display: grid; gap: 6px; }
}

.ny27-now-playing__body {
  min-width: 0;
}

.ny27-now-playing__row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px 16px;

  strong {
    color: var(--color-text-strong);
  }

  p {
    margin-top: 3px;
    color: var(--color-text-secondary);
    font-size: .85em;
  }
}

.ny27-now-playing__switch {
  display: grid;
  place-items: center start;
  padding: 3px;
  min-width: 44px;
  min-height: 30px;
  border: 1px solid var(--color-border, var(--color-text-secondary));
  border-radius: 22px;
  color: var(--color-text-secondary);
  background: var(--color-chrome-bg);
  cursor: pointer;
  transition: background-color .2s ease, border-color .2s ease, color .2s ease;

  span {
    width: 16px;
    height: 16px;
    border-radius: 50%;
    margin-left: 1px;
    background: currentColor;
    translate: 0 0;
    transition: translate .2s ease;
  }

  &[aria-checked='true'] {
    border-color: var(--color-accent);
    color: var(--color-accent);
    background: color-mix(in srgb, var(--color-chrome-bg), var(--color-accent) 18%);

    span {
      translate: 17px 0;
    }
  }

  &:focus-visible {
    outline: 2px solid var(--color-focus);
    outline-offset: 2px;
  }

  &:disabled {
    opacity: .55;
    cursor: default;
  }

  @media (hover: hover) and (pointer: fine) {
    &:hover:not(:disabled) {
      border-color: var(--color-accent);
      transition-duration: 0s;
    }
  }

  @media (pointer: coarse) {
    min-height: 44px;
  }
}

.ny27-now-playing__status {
  display: flex;
  align-items: baseline;
  gap: 7px;
  color: var(--color-text-secondary);
  font-size: .84em;

  &[data-state='active'] {
    color: var(--color-text-strong);

    .ny27-now-playing__dot {
      background: var(--color-accent);
    }
  }
}

.ny27-now-playing__dot {
  flex: 0 0 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}

@media (prefers-reduced-motion: reduce) {
  .ny27-now-playing__switch,
  .ny27-now-playing__switch span {
    transition: none;
  }
}
</style>

