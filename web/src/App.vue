<template>
  <div class="app" :style="shellStyle">
    <MenuBar
      :sidebar="appearance.sidebar"
      :rail="appearance.rail"
      :statusbar="appearance.statusbar"
      :engineos="appearance.engineos"
      :active="activePanel"
      @action="onMenuAction"
    />
    <ActivityRail v-if="appearance.rail" :active="activePanel" @select="selectPanel" @settings="openSettings('appearance')" />
    <SidebarTree
      v-if="sidebarVisible"
      :selected="selectedFixture"
      @select="onFixtureSelect"
    />
    <main class="main">
      <div class="main__body" :class="{ 'main__body--flush': activePanel === 'engineos' }">
        <EngineOsPanel v-if="activePanel === 'engineos'" />
        <OverviewPanel v-else-if="activePanel === 'overview'" />
        <ConsolePanel v-else-if="activePanel === 'console'" />
        <FixturesPanel v-else-if="activePanel === 'fixtures'" :selected="selectedFixture" @select="selectedFixture = $event" />
        <OutputsPanel v-else-if="activePanel === 'outputs'" @edit-json="openJson('outputs')" />
        <AudioPanel v-else-if="activePanel === 'audio'" />
        <MonitorPanel v-else-if="activePanel === 'monitor'" :selected="selectedFixture" @select="selectedFixture = $event" />
      </div>
    </main>
    <StatusBar v-if="appearance.statusbar" />

    <SettingsModal v-model:open="settingsOpen" :initial-section="settingsSection" />
    <JsonModal v-model:open="jsonOpen" :kind="jsonKind" />
    <UIToastHost ref="toastHost" />

    <input
      ref="showFileInput"
      type="file"
      accept=".json,application/json"
      class="sr-only"
      tabindex="-1"
      @change="onShowFile"
    >
    <input
      ref="profileFileInput"
      type="file"
      accept=".json,application/json"
      class="sr-only"
      tabindex="-1"
      @change="onProfileFile"
    >
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import MenuBar from './app/MenuBar.vue'
import ActivityRail from './app/ActivityRail.vue'
import SidebarTree from './app/SidebarTree.vue'
import StatusBar from './app/StatusBar.vue'
import OverviewPanel from './components/overview/OverviewPanel.vue'
import EngineOsPanel from './components/engine/EngineOsPanel.vue'
import ConsolePanel from './components/console/ConsolePanel.vue'
import FixturesPanel from './components/fixtures/FixturesPanel.vue'
import OutputsPanel from './components/outputs/OutputsPanel.vue'
import AudioPanel from './components/audio/AudioPanel.vue'
import MonitorPanel from './components/monitor/MonitorPanel.vue'
import SettingsModal from './components/dialogs/SettingsModal.vue'
import JsonModal from './components/dialogs/JsonModal.vue'
import UIToastHost, { type ToastItem } from './shared/ui/UIToastHost.vue'
import { useShowStore } from './stores/show'
import { useAppearanceStore, type LangId } from './stores/appearance'

type PanelId = 'engineos' | 'overview' | 'console' | 'fixtures' | 'outputs' | 'audio' | 'monitor'
type SettingsSection = 'appearance' | 'effects' | 'shortcuts' | 'connection' | 'about'

const { t } = useI18n()
const show = useShowStore()
const appearance = useAppearanceStore()

const PANEL_IDS: PanelId[] = ['engineos', 'overview', 'console', 'fixtures', 'outputs', 'audio', 'monitor']

// The activity rail is the single section selector; Overview is the default.
const activePanel = ref<PanelId>('overview')
const selectedFixture = ref<number | null>(null)

const settingsOpen = ref(false)
const settingsSection = ref<SettingsSection>('appearance')
const jsonOpen = ref(false)
const jsonKind = ref<'outputs' | 'patch'>('outputs')

const toastHost = ref<InstanceType<typeof UIToastHost> | null>(null)
const showFileInput = ref<HTMLInputElement | null>(null)
const profileFileInput = ref<HTMLInputElement | null>(null)

  // The fixture sidebar only exists on the Fixtures page; on every other
  // panel the grid collapses to rail + main.
  const sidebarVisible = computed(() => appearance.sidebar && activePanel.value === 'fixtures')

  const shellStyle = computed(() => {
    const three = sidebarVisible.value
    const cols = three ? 'auto auto minmax(0, 1fr)' : (appearance.rail ? 'auto 1fr' : '1fr')
    const mid = three ? 'rail sidebar main' : (appearance.rail ? 'rail main' : 'main main')
    const head = three ? 'menubar menubar menubar' : 'menubar menubar'
    const rows = ['34px', 'minmax(0, 1fr)', ...(appearance.statusbar ? ['24px'] : [])].join(' ')
    const foot = appearance.statusbar ? (three ? 'status status status' : 'status status') : ''
    const areas = [head, mid, ...(foot ? [foot] : [])].map(row => `'${row}'`).join(' ')
    return { gridTemplateColumns: cols, gridTemplateRows: rows, gridTemplateAreas: areas }
  })

function selectPanel(id: string) {
  if (PANEL_IDS.includes(id as PanelId)) activePanel.value = id as PanelId
}

// Clicking a fixture in the tree selects it and opens the fixtures panel,
// where the inspector lives (not inside the narrow sidebar).
function onFixtureSelect(index: number) {
  selectedFixture.value = index
  selectPanel('fixtures')
}

function openSettings(section: SettingsSection) {
  settingsSection.value = section
  settingsOpen.value = true
}

function openJson(kind: 'outputs' | 'patch') {
  jsonKind.value = kind
  jsonOpen.value = true
}

function toast(severity: ToastItem['severity'], summary: string, detail?: string) {
  toastHost.value?.show({ severity, summary, detail, duration: 6000 })
}

function download(name: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  URL.revokeObjectURL(url)
}

async function readJsonFile(input: HTMLInputElement): Promise<unknown> {
  const file = input.files?.[0]
  input.value = ''
  if (!file) return undefined
  const text = await file.text()
  return JSON.parse(text)
}

async function onShowFile(event: Event) {
  const input = event.target as HTMLInputElement
  try {
    const data = await readJsonFile(input)
    if (data === undefined) return
    show.importShow(data)
    toast('success', t('menu.importShow'))
  } catch (err) {
    toast('error', t('dialogs.importError'), err instanceof Error ? err.message : String(err))
  }
}

async function onProfileFile(event: Event) {
  const input = event.target as HTMLInputElement
  try {
    const data = await readJsonFile(input)
    if (data === undefined) return
    show.importProfile(data)
    toast('success', t('menu.importProfile'))
  } catch (err) {
    toast('error', t('dialogs.importError'), err instanceof Error ? err.message : String(err))
  }
}

function onMenuAction(action: string) {
  switch (action) {
    case 'importShow': showFileInput.value?.click(); break
    case 'exportShow': download('ozl-dmx-show.json', show.draft); break
    case 'importProfile': profileFileInput.value?.click(); break
    case 'exportProfiles': download('ozl-dmx-profiles.json', show.draft.customProfiles ?? {}); break
    case 'revert': show.revert(); break
    case 'jsonOutputs': openJson('outputs'); break
    case 'jsonPatch': openJson('patch'); break
    case 'connection': openSettings('connection'); break
    case 'refresh': show.refresh().catch(() => {}); break
    case 'settings': openSettings('appearance'); break
    case 'sidebar': appearance.sidebar = !appearance.sidebar; break
    case 'rail': appearance.rail = !appearance.rail; break
    case 'statusbar': appearance.statusbar = !appearance.statusbar; break
    case 'engineosToggle':
      appearance.engineos = !appearance.engineos
      if (!appearance.engineos && activePanel.value === 'engineos') selectPanel('overview')
      break
    case 'shortcuts': openSettings('shortcuts'); break
    case 'about': openSettings('about'); break
    default:
      // View menu navigates instead of toggling panel visibility.
      if (action.startsWith('panel:')) selectPanel(action.slice(6))
  }
}

function onKeydown(event: KeyboardEvent) {
  const target = event.target as HTMLElement | null
  const mod = event.ctrlKey || event.metaKey
  if (mod && (event.shiftKey || event.altKey) && event.key.toLowerCase() === 'b') {
    // Ctrl+Shift+B toggles the Engine OS page; Ctrl+Alt+B is a duplicate
    // because browsers reserve Ctrl+Shift+B for their own bookmarks bar.
    if (target?.isContentEditable) return
    event.preventDefault()
    appearance.engineos = !appearance.engineos
    if (!appearance.engineos && activePanel.value === 'engineos') selectPanel('overview')
    return
  }
  if (mod && event.key.toLowerCase() === 'b') {
    // Ctrl+B toggles the activity rail visibility; editable text is excluded.
    if (target?.isContentEditable) return
    event.preventDefault()
    appearance.rail = !appearance.rail
    return
  }
  if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return
  if (mod && event.key.toLowerCase() === 's') {
    event.preventDefault()
    show.apply().catch(() => {})
  } else if (mod && event.key === ',') {
    event.preventDefault()
    openSettings('appearance')
  } else if (event.key === '?') {
    openSettings('shortcuts')
  }
}

function syncLanguage() {
  document.documentElement.lang = appearance.lang
}

onMounted(() => {
  show.start()
  syncLanguage()
  window.addEventListener('keydown', onKeydown)
})

onBeforeUnmount(() => {
  show.dispose()
  window.removeEventListener('keydown', onKeydown)
})

// Keep <html lang> in sync with the appearance language setting.
const stopLangWatch = appearance.$subscribe((_mutation, state) => {
  document.documentElement.lang = state.lang as LangId
})
onBeforeUnmount(stopLangWatch)
</script>