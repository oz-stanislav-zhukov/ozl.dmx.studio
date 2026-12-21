<template>
  <UIModal
    id="settings"
    :title="t('settings.title')"
    :open="open"
    :before-close="allowClose"
    size="lg"
    :close-label="t('workbench.close')"
    @update:open="$emit('update:open', $event)"
  >
    <div class="settings settings-workbench">
      <nav class="settings__nav" :aria-label="t('workbench.sections')">
        <div class="settings-workbench__nav-label" aria-hidden="true">{{ t('workbench.sections') }}</div>
        <div class="settings-workbench__tabs" role="tablist" :aria-label="t('settings.title')" @keydown="moveTab">
          <button
            v-for="section in sections"
            :key="section.id"
            :id="'studio-setting-' + section.id"
            type="button"
            role="tab"
            aria-controls="studio-settings-content"
            :tabindex="active === section.id ? 0 : -1"
            :aria-selected="active === section.id"
            class="settings__nav-btn"
            @click="active = section.id"
          >
            <UIIcon :name="section.icon" :size="14" />
            <span>{{ section.label }}</span>
          </button>
        </div>
      </nav>
      <div
        id="studio-settings-content"
        ref="content"
        class="settings__content"
        role="tabpanel"
        tabindex="0"
        :aria-labelledby="'studio-setting-' + active"
      >
        <header class="settings-workbench__heading">
          <h3>{{ sections.find(section => section.id === active)?.label }}</h3>
          <p v-if="active === 'account'">{{ accountCopy.intro }}</p>
          <p v-else-if="active !== 'ny27' && active !== 'audio' && active !== 'apps'">{{ t('workbench.' + active) }}</p>
        </header>
        <AccountPanel v-if="active === 'account'" />
        <template v-else-if="active === 'appearance'">
          <div class="settings-group">
            <div class="settings-group__row settings-workbench__theme-row">
              <h4 id="studio-theme-label" class="settings-workbench__subheading">{{ t('settings.theme') }}</h4>
              <div class="studio-themes" role="group" aria-labelledby="studio-theme-label">
                <button
                  v-for="theme in themes"
                  :key="theme"
                  type="button"
                  class="studio-themes__option"
                  :aria-pressed="appearance.theme === theme"
                  @click="appearance.theme = theme"
                >
                  <span
                    class="studio-themes__sample"
                    :data-theme="theme"
                    aria-hidden="true"
                  />
                  <span>{{ t('workbench.themes.' + theme) }}</span>
                  <UIIcon v-if="appearance.theme === theme" name="check-circle-fill" :size="13" />
                </button>
              </div>
            </div>
            <div class="settings-group__row">
              <div class="settings-group__text">
                <strong>{{ t('settings.language') }}</strong>
              </div>
              <UISelect v-model="langModel" :options="langOptions" :aria-label="t('settings.language')" />
            </div>
          </div>
          <h4 class="settings-workbench__subheading">{{ t('settings.effects') }}</h4>
          <div class="settings-group">
            <div class="settings-group__row">
              <div class="settings-group__text">
                <strong>{{ t('settings.reduceMotion') }}</strong>
                <span id="studio-motion-desc">{{ t('settings.reduceMotionDesc') }}</span>
              </div>
              <UISwitch v-model="appearance.reduceMotion" :aria-label="t('settings.reduceMotion')" aria-describedby="studio-motion-desc" />
            </div>
            <div class="settings-group__row">
              <div class="settings-group__text">
                <strong>{{ t('settings.materialClick') }}</strong>
                <span id="studio-click-desc">{{ t('settings.materialClickDesc') }}</span>
              </div>
              <UISwitch v-model="appearance.materialClick" :aria-label="t('settings.materialClick')" aria-describedby="studio-click-desc" />
            </div>
          </div>
        </template>

        <MusicApps v-else-if="active === 'apps'" />
        <AudioPanel v-else-if="active === 'audio'" />
        <template v-else-if="active === 'lights'">
          <div class="settings-group"><ShowProgram /></div>
        </template>

        <template v-else-if="active === 'outputs'">
          <OutputsPanel @edit-json="$emit('editJson')" />
        </template>

        <template v-else-if="active === 'shortcuts'">
          <table class="shortcut-table">
            <tbody>
              <tr><td>{{ t('shortcuts.apply') }}</td><td><span class="kbd">Ctrl+S</span></td></tr>
              <tr><td>{{ t('shortcuts.settings') }}</td><td><span class="kbd">Ctrl+,</span></td></tr>
              <tr><td>{{ t('shortcuts.rail') }}</td><td><span class="kbd">Ctrl+B</span></td></tr>
              <tr><td>{{ t('shortcuts.menubar') }}</td><td><span class="kbd">Ctrl+Shift+B</span> <span class="kbd">Ctrl+Alt+B</span></td></tr>
              <tr><td>{{ t('shortcuts.statusbar') }}</td><td><span class="kbd">{{ t('menu.view') }}</span></td></tr>
              <tr><td>{{ t('shortcuts.shortcuts') }}</td><td><span class="kbd">?</span></td></tr>
              <tr><td>{{ t('shortcuts.escape') }}</td><td><span class="kbd">Esc</span></td></tr>
            </tbody>
          </table>
        </template>

        <template v-else-if="active === 'connection'">
          <h4 class="settings-workbench__subheading">{{ t('workbench.monitoring') }}</h4>
          <div class="settings-group">
            <div class="settings-group__row">
              <div class="settings-group__text">
                <strong>{{ t('settings.statusMode') }}</strong>
                <span>{{ t('settings.statusModeDesc') }}</span>
                <span v-if="show.connected && show.statusMode === 'push' && !show.pushing">{{ t('settings.statusModeWaiting') }}</span>
              </div>
              <UISelect v-model="statusModeModel" :options="statusModeOptions" :aria-label="t('settings.statusMode')" />
            </div>
            <div class="settings-group__row">
              <div class="settings-group__text">
                <strong>{{ t('settings.pollInterval') }}</strong>
                <span>{{ t('settings.pollIntervalDesc') }}</span>
              </div>
              <UISelect v-model="pollModel" :options="pollOptions" :aria-label="t('settings.pollInterval')" />
            </div>
            <div class="settings-group__row">
              <div class="settings-group__text">
                <strong>{{ t('settings.laneWave') }}</strong>
                <span>{{ t('settings.laneWaveDesc') }}</span>
              </div>
              <UISelect v-model="laneWaveMode" :options="laneWaveOptions" :aria-label="t('settings.laneWave')" />
            </div>
            <WaveCacheRow />
            <div class="settings-group__row">
              <div class="settings-group__text">
                <strong>{{ t('settings.deckFaders') }}</strong>
                <span id="studio-deck-faders-desc">{{ t('settings.deckFadersDesc') }}</span>
              </div>
              <UISwitch v-model="deckFadersEnabled" :aria-label="t('settings.deckFaders')" aria-describedby="studio-deck-faders-desc" />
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
          <h4 class="settings-workbench__subheading">{{ t('workbench.routing') }}</h4>
        </template>

        <template v-if="active === 'audio' || active === 'lights' || active === 'outputs'">
          <div class="settings-workbench__apply">
            <span role="status">
              <UIIcon :name="!show.connected ? 'plug' : show.dirty ? 'pencil' : 'check-circle'" :size="13" />
              {{ show.busy ? t('workbench.applying') : !show.connected ? t('workbench.offlineDraft') : show.dirty ? t('console.dirty') : t('workbench.noEdits') }}
            </span>
            <UIButton variant="primary" :busy="show.busy" :disabled="!show.dirty || !show.connected" @click="applyShow">
              {{ t('console.apply') }}
            </UIButton>
          </div>
          <p v-if="applyError" class="settings-workbench__error is-selectable" role="alert">{{ applyError }}</p>
        </template>

        <template v-if="open && active === 'ny27' && supportsNy27Key">
          <div class="settings-group">
            <NowPlayingControl ref="nowPlaying" />
            <NowPlayingControl ref="playHistory" history />
            <Ny27AdminKeySettings />
            <NowPlayingKeyControl @changed="nowPlaying?.refresh(); playHistory?.refresh()" />
            <StageSoundQuality />
            <SiteSwitches />
          </div>
        </template>

        <template v-if="active === 'about'">
          <div class="settings-group">
            <div class="settings-group__row">
              <div class="settings-group__text">
                <strong>{{ t('settings.version') }}</strong>
              </div>
              <span class="settings-group__stat is-selectable">{{ show.bridgeInfo?.version || VERSION }}</span>
            </div>
            <p class="settings-workbench__about">{{ t('settings.aboutText') }}</p>
          </div>
        </template>
        <ConnectionSettings v-if="visitedConnection" ref="connectionSettings" v-show="active === 'connection'" />
      </div>
    </div>
  </UIModal>
  <DiscardEditsModal id="discard-settings" v-model:open="discardOpen" @discard="$emit('update:open', false)" />
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import './SettingsModal.scss'
import UIModal from '../../shared/ui/UIModal.vue'
import UIButton from '../../shared/ui/UIButton.vue'
import UIIcon from '../../shared/ui/UIIcon.vue'
import UISelect from '../../shared/ui/UISelect.vue'
import UISwitch from '../../shared/ui/UISwitch.vue'
import ConnectionSettings from './ConnectionSettings.vue'
import WaveCacheRow from './WaveCacheRow.vue'
import DiscardEditsModal from './DiscardEditsModal.vue'
import OutputsPanel from '../outputs/OutputsPanel.vue'
import { useMusicCopy } from '../ny27/music'
import AccountPanel from '../account/AccountPanel.vue'
import { useAccountStrings } from '../../i18n/account'
import { hasAccounts } from '../../services/account/api'
import MusicApps from '../ny27/MusicApps.vue'
import AudioPanel from '../audio/AudioPanel.vue'
import ShowProgram from '../audio/ShowProgram.vue'
import Ny27AdminKeySettings from '../ny27/Ny27AdminKeySettings.vue'
import NowPlayingControl from '../ny27/NowPlayingControl.vue'
import NowPlayingKeyControl from '../ny27/NowPlayingKeyControl.vue'
import StageSoundQuality from '../ny27/StageSoundQuality.vue'
import SiteSwitches from '../ny27/SiteSwitches.vue'
import { getNy27AdminControl, useNy27AdminSettingsCopy } from '../ny27/ny27AdminSettings'
import { useAppearanceStore, STUDIO_THEMES, type LangId } from '../../stores/appearance'
import { useShowStore } from '../../stores/show'
import { VERSION } from '../../services/types'
import { laneWaveMode } from '../../stores/laneWave'
import { deckFadersEnabled } from '../../services/deckControl'

type SectionId = 'account' | 'appearance' | 'audio' | 'lights' | 'shortcuts' | 'outputs' | 'connection' | 'apps' | 'ny27' | 'about'

const props = defineProps<{ open: boolean; initialSection?: SectionId }>()
defineEmits<{ 'update:open': [open: boolean]; editJson: [] }>()

const { t, locale } = useI18n()
const supportsNy27Key = !!getNy27AdminControl()
const ny27AdminCopy = useNy27AdminSettingsCopy()
const appearance = useAppearanceStore()
const show = useShowStore()

const active = ref<SectionId>('appearance')
const content = ref<HTMLElement>()
const nowPlaying = ref<InstanceType<typeof NowPlayingControl>>()
const playHistory = ref<InstanceType<typeof NowPlayingControl>>()
const visitedConnection = ref(false)
const connectionSettings = ref<InstanceType<typeof ConnectionSettings>>()
const discardOpen = ref(false)
const applyError = ref('')

const accountCopy = useAccountStrings()
const musicCopy = useMusicCopy()
const sections = computed(() => [
  ...(hasAccounts ? [{ id: 'account' as const, label: accountCopy.value.title, icon: 'person-circle' }] : []),
  { id: 'appearance' as const, label: t('settings.appearance'), icon: 'palette' },
  { id: 'audio' as const, label: t('panels.audio'), icon: 'soundwave' },
  { id: 'lights' as const, label: t('showProgram.title'), icon: 'lightbulb' },
  { id: 'outputs' as const, label: t('panels.outputs'), icon: 'share' },
  { id: 'connection' as const, label: t('settings.connection'), icon: 'ethernet' },
  { id: 'apps' as const, label: musicCopy.value.apps, icon: 'grid' },
  ...(supportsNy27Key ? [{ id: 'ny27' as const, label: ny27AdminCopy.value.title, icon: 'shield-lock' }] : []),
  { id: 'shortcuts' as const, label: t('settings.shortcuts'), icon: 'keyboard' },
  { id: 'about' as const, label: t('settings.about'), icon: 'info' },
])

const themes = STUDIO_THEMES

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

const statusModeModel = computed<string>({
  get: () => show.statusMode,
  set: (value) => { show.setStatusMode(value === 'poll' ? 'poll' : 'push') },
})
const statusModeOptions = computed(() => [
  { value: 'push', label: t('settings.statusModePush') },
  { value: 'poll', label: t('settings.statusModePoll') },
])

const laneWaveOptions = computed(() => [
  { value: 'detail', label: t('settings.laneWaveDetail') },
  { value: 'numark', label: t('settings.laneWaveNumark') },
  { value: 'simple', label: t('settings.laneWaveSimple') },
])

const pollOptions = computed(() =>
  [100, 200, 500, 1000].map((ms) => ({
    value: String(ms),
    label: t('settings.pollRate', { ms, hz: 1000 / ms }),
  }))
)

const sourceAge = computed(() => {
  const age = show.status?.decksAgeMs
  if (!show.connected || age == null || !Number.isFinite(age) || age < 0) return t('common.na')
  return `${Math.round(age)} ${t('status.ms')}`
})

// Explicit apply only: light settings never auto-apply and never start output.
async function applyShow() {
  applyError.value = ''
  try {
    await show.apply()
  } catch (error) {
    applyError.value = error instanceof Error ? error.message : String(error)
  }
}

function moveTab(event: KeyboardEvent) {
  const last = sections.value.length - 1
  const current = sections.value.findIndex(section => section.id === active.value)
  let index = current
  if (['ArrowDown', 'ArrowRight'].includes(event.key)) index = (current + 1) % (last + 1)
  else if (['ArrowUp', 'ArrowLeft'].includes(event.key)) index = (current + last) % (last + 1)
  else if (event.key === 'Home') index = 0
  else if (event.key === 'End') index = last
  else return
  event.preventDefault()
  active.value = sections.value[index]!.id
  document.getElementById('studio-setting-' + active.value)?.focus()
}

watch(active, async (value) => {
  if (value === 'connection') visitedConnection.value = true
  await nextTick()
  content.value?.scrollTo(0, 0)
})

function allowClose() {
  const connection = connectionSettings.value
  if (connection && connection.busy !== 'none') return false
  if (!connection?.dirty) return true
  discardOpen.value = true
  return false
}

watch(() => props.open, (open) => {
  discardOpen.value = false
  if (open) {
    active.value = props.initialSection ?? 'appearance'
    visitedConnection.value = active.value === 'connection'
    applyError.value = ''
  }
})
</script>