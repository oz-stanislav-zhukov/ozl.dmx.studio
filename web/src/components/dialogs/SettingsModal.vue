<template>
  <UIModal
    id="settings"
    :title="t('settings.title')"
    :open="open"
    size="lg"
    :close-label="t('dialogs.cancel')"
    @update:open="$emit('update:open', $event)"
  >
    <div class="settings">
      <nav class="settings__nav">
        <button
          v-for="section in sections"
          :key="section.id"
          type="button"
          class="settings__nav-btn"
          :class="{ 'settings__nav-btn--active': active === section.id }"
          @click="active = section.id"
        >
          <UIIcon :name="section.icon" :size="14" />
          {{ section.label }}
        </button>
      </nav>
      <div class="settings__content">
        <template v-if="active === 'appearance'">
          <div class="settings-group">
            <div class="settings-group__row">
              <div class="settings-group__text">
                <strong>{{ t('settings.theme') }}</strong>
              </div>
              <div class="theme-swatches">
                <button
                  v-for="theme in themes"
                  :key="theme.id"
                  type="button"
                  class="theme-swatches__btn"
                  :class="{ 'theme-swatches__btn--active': appearance.theme === theme.id }"
                  :style="{ background: theme.swatch }"
                  :aria-label="theme.label"
                  v-tippy="{ content: theme.label, theme: 'ozl' }"
                  @click="appearance.theme = theme.id"
                />
              </div>
            </div>
            <div class="settings-group__row">
              <div class="settings-group__text">
                <strong>{{ t('settings.language') }}</strong>
              </div>
              <UISelect v-model="langModel" :options="langOptions" />
            </div>
          </div>
        </template>

        <template v-else-if="active === 'effects'">
          <div class="settings-group">
            <div class="settings-group__row">
              <div class="settings-group__text">
                <strong>{{ t('settings.reduceMotion') }}</strong>
                <span>{{ t('settings.reduceMotionDesc') }}</span>
              </div>
              <UISwitch v-model="appearance.reduceMotion" />
            </div>
            <div class="settings-group__row">
              <div class="settings-group__text">
                <strong>{{ t('settings.materialClick') }}</strong>
                <span>{{ t('settings.materialClickDesc') }}</span>
              </div>
              <UISwitch v-model="appearance.materialClick" />
            </div>
          </div>
        </template>

        <template v-else-if="active === 'lights'">
          <div class="settings-group">
            <ShowProgram />
            <div class="settings-apply">
              <button
                type="button"
                class="settings-apply__btn"
                :disabled="!show.dirty || show.busy || !show.connected"
                @click="applyShow"
              >
                {{ t('toolbar.apply') }}
              </button>
              <span class="settings-apply__hint">{{ t('showProgram.applyHint') }}</span>
            </div>
          </div>
        </template>

        <template v-else-if="active === 'shortcuts'">
          <table class="shortcut-table">
            <tbody>
              <tr><td>{{ t('shortcuts.apply') }}</td><td><span class="kbd">Ctrl+S</span></td></tr>
              <tr><td>{{ t('shortcuts.settings') }}</td><td><span class="kbd">Ctrl+,</span></td></tr>
              <tr><td>{{ t('shortcuts.sidebar') }}</td><td><span class="kbd">Ctrl+B</span></td></tr>
              <tr><td>{{ t('shortcuts.shortcuts') }}</td><td><span class="kbd">?</span></td></tr>
              <tr><td>{{ t('shortcuts.escape') }}</td><td><span class="kbd">Esc</span></td></tr>
            </tbody>
          </table>
        </template>

        <template v-else-if="active === 'connection'">
          <div class="settings-group">
            <div class="settings-group__row">
              <div class="settings-group__text">
                <strong>{{ t('settings.pollInterval') }}</strong>
                <span>{{ t('settings.pollIntervalDesc') }}</span>
              </div>
              <UISelect v-model="pollModel" :options="pollOptions" />
            </div>
            <div class="settings-group__row">
              <div class="settings-group__text">
                <strong>{{ t('status.rtt') }}</strong>
              </div>
              <span class="settings-group__stat is-selectable">
                {{ show.connected ? Math.round(show.rtt) : t('common.na') }}{{ show.connected ? ' ' + t('status.ms') : '' }}
              </span>
            </div>
            <div class="settings-group__row">
              <div class="settings-group__text">
                <strong>{{ t('settings.sourceAge') }}</strong>
              </div>
              <span class="settings-group__stat is-selectable">{{ sourceAge }}</span>
            </div>
          </div>
          <ConnectionSettings />
        </template>

        <template v-else>
          <div class="settings-group">
            <div class="settings-group__row">
              <div class="settings-group__text">
                <strong>{{ t('settings.version') }}</strong>
                <span class="is-selectable">{{ VERSION }}</span>
              </div>
            </div>
            <div class="settings-group__row">
              <div class="settings-group__text">
                <span>{{ t('settings.aboutText') }}</span>
              </div>
            </div>
          </div>
        </template>
      </div>
    </div>
  </UIModal>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import UIModal from '../../shared/ui/UIModal.vue'
import UIIcon from '../../shared/ui/UIIcon.vue'
import UISelect from '../../shared/ui/UISelect.vue'
import UISwitch from '../../shared/ui/UISwitch.vue'
import ConnectionSettings from './ConnectionSettings.vue'
import ShowProgram from '../audio/ShowProgram.vue'
import { useAppearanceStore, type LangId, type ThemeId } from '../../stores/appearance'
import { useShowStore } from '../../stores/show'
import { VERSION } from '../../services/types'

type SectionId = 'appearance' | 'effects' | 'lights' | 'shortcuts' | 'connection' | 'about'

const props = defineProps<{ open: boolean; initialSection?: SectionId }>()
defineEmits<{ 'update:open': [open: boolean] }>()

const { t, locale } = useI18n()
const appearance = useAppearanceStore()
const show = useShowStore()

const active = ref<SectionId>('appearance')

const sections = computed(() => [
  { id: 'appearance' as const, label: t('settings.appearance'), icon: 'palette' },
  { id: 'effects' as const, label: t('settings.effects'), icon: 'sparkles' },
  { id: 'lights' as const, label: t('showProgram.title'), icon: 'sparkles' },
  { id: 'shortcuts' as const, label: t('settings.shortcuts'), icon: 'keyboard' },
  { id: 'connection' as const, label: t('settings.connection'), icon: 'terminal' },
  { id: 'about' as const, label: t('settings.about'), icon: 'info' },
])

const themes: { id: ThemeId; label: string; swatch: string }[] = [
  { id: 'ny27', label: 'NY27', swatch: 'linear-gradient(135deg, #140d20 50%, #ab4ff4 50%)' },
  { id: 'default', label: 'Default', swatch: 'linear-gradient(135deg, #212121 50%, #75a7ff 50%)' },
  { id: 'light', label: 'Light', swatch: 'linear-gradient(135deg, #ffffff 50%, #337dff 50%)' },
  { id: 'emerald', label: 'Emerald', swatch: 'linear-gradient(135deg, #111613 50%, #0fbf9e 50%)' },
  { id: 'night-blue', label: 'Night Blue', swatch: 'linear-gradient(135deg, #121e36 50%, #80adff 50%)' },
  { id: 'par8dj', label: 'Par8DJ', swatch: 'linear-gradient(135deg, #191c20 50%, #14d9c5 50%)' },
]

const langModel = computed<LangId>({
  get: () => appearance.lang,
  set: (value) => {
    appearance.lang = value
    locale.value = value
  },
})

const langOptions = computed(() => [
  { value: 'ru', label: t('settings.langRu') },
  { value: 'en', label: t('settings.langEn') },
])

// Real refresh rate of the lightweight status polling (store-owned setting,
// persisted by the store). One request in flight at a time, no WebSocket.
const pollModel = computed<string>({
  get: () => String(show.pollIntervalMs ?? 200),
  set: (value) => { show.setPollInterval(Number(value)) },
})

const pollOptions = computed(() =>
  [100, 200, 500, 1000].map((ms) => ({
    value: String(ms),
    label: t('settings.pollRate', { ms, hz: 1000 / ms }),
  }))
)

const sourceAge = computed(() => {
  const age = show.status?.decksAgeMs
  if (!show.connected || age == null || !Number.isFinite(age)) return t('common.na')
  return `${Math.round(age)} ${t('status.ms')}`
})

// Explicit apply only: light settings never auto-apply and never start output.
// Failures are surfaced by the store status bar, so no local error state here.
function applyShow() {
  void show.apply().catch(() => { /* handled by store actionError */ })
}

watch(() => props.open, (open) => {
  if (open) active.value = props.initialSection ?? 'appearance'
})
</script>

<style scoped>
.settings-apply {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid var(--color-border, transparent);
}
.settings-apply__btn {
  height: 30px;
  padding: 0 12px;
  font-size: 13px;
  line-height: 1;
  color: var(--color-text);
  background: var(--color-block);
  border: 1px solid var(--color-border, rgba(128, 128, 128, 0.35));
  border-radius: 7px;
  cursor: pointer;
  transition: .2s;
}
.settings-apply__btn:hover:enabled {
  transition: 0s;
  background: color-mix(in srgb, var(--color-text) 8%, var(--color-block));
}
.settings-apply__btn:active:enabled {
  transition: 0s;
  transform: scale(.98);
}
.settings-apply__btn:disabled {
  opacity: .5;
  cursor: default;
}
.settings-apply__btn:focus-visible {
  outline: 2px solid var(--color-accent, currentColor);
  outline-offset: 1px;
}
.settings-apply__hint {
  font-size: 12px;
  color: var(--color-text-secondary);
}
</style>