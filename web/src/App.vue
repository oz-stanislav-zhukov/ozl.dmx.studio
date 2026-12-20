<template>
  <div class="app" :style="shellStyle">
    <MenuBar
      v-if="appearance.menubar"
      :sidebar="appearance.sidebar"
      :rail="appearance.rail"
      :statusbar="appearance.statusbar"
      :menubar="appearance.menubar"
      :active="activePanel"
      @action="onMenuAction"
    />
    <ActivityRail v-if="appearance.rail" :active="activePanel" @select="selectPanel" @settings="openSettings('appearance')" @account="openSettings('account')" />
    <SidebarTree
      v-if="sidebarVisible"
      :selected="activePanel === 'looks' ? looksFixture : selectedFixture"
      :common="activePanel === 'looks' ? lightLooksCopy(locale).devices.mode : undefined"
      @select="onFixtureSelect"
      @edit="openFixture"
      @common="looksFixture = null"
    />
    <main class="main">
      <div ref="mainBody" class="main__body" :class="{ 'main__body--flush': activePanel === 'engineos' }">
        <!-- These keep what was open, selected and loaded; others own timers or sockets and start anew. -->
        <KeepAlive :include="['EngineOsPanel', 'OverviewPanel', 'ManualFixturesPanel', 'LightLooksPanel']">
        <EngineOsPanel v-if="activePanel === 'engineos'" />
        <OverviewPanel v-else-if="activePanel === 'overview'" />
        <ConsolePanel v-else-if="activePanel === 'console'" />
        <FixturesPanel v-else-if="activePanel === 'fixtures'" :selected="selectedFixture" @select="selectedFixture = $event" />
        <LightLooksPanel v-else-if="activePanel === 'looks'" :fixture="looksFixture" :all="!sidebarVisible" />
        <MonitorPanel v-else-if="activePanel === 'monitor'" :selected="selectedFixture" @select="selectedFixture = $event" />
        <ManualFixturesPanel
          v-else-if="activePanel === 'manualfixtures'" :status="show.status" :connected="show.connected"
        />
        <Ny27Panel
          v-else-if="activePanel === 'ny27'" :settings-open="settingsOpen"
          @access-settings="openSettings('ny27')" @apps="openSettings('apps')"
        />
        </KeepAlive>
      </div>
    </main>
    <StatusBar v-if="appearance.statusbar" />

    <SettingsModal v-model:open="settingsOpen" :initial-section="settingsSection" @edit-json="openJson('outputs')" />
    <JsonModal v-model:open="jsonOpen" :kind="jsonKind" />
    <GuideModal v-model:open="guideOpen" />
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
import { computed, nextTick, onBeforeUnmount, onMounted, provide, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import MenuBar from './app/MenuBar.vue'
import ActivityRail from './app/ActivityRail.vue'
import SidebarTree from './app/SidebarTree.vue'
import StatusBar from './app/StatusBar.vue'
import OverviewPanel from './components/overview/OverviewPanel.vue'
import EngineOsPanel from './components/engine/EngineOsPanel.vue'
import ConsolePanel from './components/console/ConsolePanel.vue'
import FixturesPanel from './components/fixtures/FixturesPanel.vue'
import ManualFixturesPanel from './components/fixtures/ManualFixturesPanel.vue'
import LightLooksPanel from './components/looks/LightLooksPanel.vue'
import MonitorPanel from './components/monitor/MonitorPanel.vue'
import Ny27Panel from './components/ny27/Ny27Panel.vue'
import { lookingAtOrders, watchOrders } from './components/ny27/ordersWatch'
import { useNy27OrdersCopy } from './components/ny27/ny27OrdersCopy'
import { subscribeNy27TrackPrefill } from './components/ny27requests/ny27RequestsDraft'
import { openStack } from './shared/ui/modalStack'
import SettingsModal from './components/dialogs/SettingsModal.vue'
import JsonModal from './components/dialogs/JsonModal.vue'
import GuideModal from './components/dialogs/GuideModal.vue'
import UIToastHost, { type ToastItem } from './shared/ui/UIToastHost.vue'
import { useShowStore } from './stores/show'
import { fixtureManualKey } from './services/manualControl'
import { lightLooksCopy } from './i18n/lightLooks'
import { useStudioFixtureManual } from './services/studioFixtureManual'
import { midiKeysKey, useMidiKeys } from './services/midiKeys'
import { bindsKey, useBinds } from './services/binds/useBinds'
import { heldLooksKey } from './services/heldLooks'
import { useArrived } from './services/account/useArrived'
import { manualEntryKey } from './services/manualEntry'
import { rawFadersKey } from './services/rawFaders'
import { scopedManualSourceKey } from './services/scopedManualSource'
import { useAppearanceStore, type LangId } from './stores/appearance'

type PanelId = 'engineos' | 'overview' | 'console' | 'fixtures' | 'looks' | 'monitor' | 'manualfixtures' | 'ny27'
type SettingsSection = 'account' | 'appearance' | 'shortcuts' | 'outputs' | 'connection' | 'apps' | 'ny27' | 'about'

const { t, locale } = useI18n()
const show = useShowStore()
const appearance = useAppearanceStore()
const manual = useStudioFixtureManual(show)
provide(fixtureManualKey, manual)
provide(scopedManualSourceKey, manual.sources)
provide(rawFadersKey, manual.raw)
provide(heldLooksKey, manual.looks)
provide(manualEntryKey, manual.entry)
const midi = useMidiKeys(show, manual, manual.raw, manual.mix)
provide(midiKeysKey, midi)
provide(bindsKey, useBinds({ show, control: manual, raw: manual.raw, mix: manual.mix, sources: manual.sources, looks: manual.looks, entry: manual.entry, midi }))

const PANEL_IDS: PanelId[] = ['engineos', 'overview', 'console', 'fixtures', 'looks', 'monitor', 'manualfixtures', 'ny27']

// The activity rail is the single section selector; Overview is the default.
const activePanel = ref<PanelId>('overview')
// Every section comes back scrolled to where it was left.
const mainBody = ref<HTMLElement | null>(null)
const scrolled = new Map<PanelId, number>()
watch(activePanel, (next, previous) => {
  scrolled.set(previous, mainBody.value?.scrollTop ?? 0)
  void nextTick(() => { if (mainBody.value) mainBody.value.scrollTop = scrolled.get(next) ?? 0 })
})
const selectedFixture = ref<number | null>(null)
// Light looks keep their own choice; null is what all fixtures share.
const looksFixture = ref<number | null>(null)

const settingsOpen = ref(false)
const settingsSection = ref<SettingsSection>('appearance')
const jsonOpen = ref(false)
const guideOpen = ref(false)
const jsonKind = ref<'outputs' | 'patch'>('outputs')
let releaseNy27Prefill: (() => void) | undefined
let awaitingNy27Panel = false

function revealNy27Prefill() {
  if (!awaitingNy27Panel || openStack.length || settingsOpen.value || jsonOpen.value || guideOpen.value) return
  awaitingNy27Panel = false
  selectPanel('ny27')
}
watch([() => openStack.length, settingsOpen, jsonOpen, guideOpen], revealNy27Prefill)

const toastHost = ref<InstanceType<typeof UIToastHost> | null>(null)
const showFileInput = ref<HTMLInputElement | null>(null)
const profileFileInput = ref<HTMLInputElement | null>(null)

  // The fixture sidebar only exists on Fixtures and Light looks; on every other
  // panel the grid collapses to rail + main.
  const sidebarVisible = computed(() => appearance.sidebar && (activePanel.value === 'fixtures' || activePanel.value === 'looks'))

  const shellStyle = computed(() => {
    const three = sidebarVisible.value
    const cols = three ? 'auto auto minmax(0, 1fr)' : (appearance.rail ? 'auto 1fr' : '1fr')
    const mid = three ? 'rail sidebar main' : (appearance.rail ? 'rail main' : 'main main')
    const head = three ? 'menubar menubar menubar' : 'menubar menubar'
    const rows = [appearance.menubar ? '34px' : '', 'minmax(0, 1fr)', ...(appearance.statusbar ? ['24px'] : [])].filter(Boolean).join(' ')
    const foot = appearance.statusbar ? (three ? 'status status status' : 'status status') : ''
    const areas = [appearance.menubar ? head : '', mid, ...(foot ? [foot] : [])].filter(Boolean).map(row => `'${row}'`).join(' ')
    return { gridTemplateColumns: cols, gridTemplateRows: rows, gridTemplateAreas: areas }
  })

function selectPanel(id: string) {
  if (PANEL_IDS.includes(id as PanelId)) activePanel.value = id as PanelId
}

// On Light looks the tree switches whose settings are shown. Elsewhere
// clicking a fixture in the tree selects it and opens the fixtures panel,
// where the inspector lives (not inside the narrow sidebar).
function onFixtureSelect(index: number) {
  if (activePanel.value === 'looks') looksFixture.value = index
  else openFixture(index)
}

function openFixture(index: number) {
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

useArrived(show, toast, () => openSettings('account'))

// Requests from the site: a note and a badge on the rail, the search starts by itself.
const ordersCopy = useNy27OrdersCopy().copy
watch(activePanel, panel => lookingAtOrders(panel === 'ny27'), { immediate: true })
onBeforeUnmount(watchOrders(orders => {
  if (activePanel.value === 'ny27') return
  const one = orders.length === 1 ? orders[0]! : null
  toast('info', one ? ordersCopy.value.arrivedOne : ordersCopy.value.arrivedMany.replace('{n}', String(orders.length)),
    one ? [one.artist, one.title].filter(Boolean).join(' · ') : undefined)
}))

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
    case 'menubar': appearance.menubar = !appearance.menubar; break
    case 'guide':
      document.querySelector<HTMLElement>('[data-menu="help"]')?.focus({ preventScroll: true })
      guideOpen.value = true
      break
    case 'shortcuts': openSettings('shortcuts'); break
    case 'about': openSettings('about'); break
    default:
      // View menu navigates instead of toggling panel visibility.
      if (action.startsWith('panel:')) selectPanel(action.slice(6))
  }
}

function onKeydown(event: KeyboardEvent) {
  if (guideOpen.value) return
  const target = event.target as HTMLElement | null
  const mod = event.ctrlKey || event.metaKey
  if (mod && (event.shiftKey || event.altKey) && event.key.toLowerCase() === 'b') {
    // Ctrl+Shift+B (or Ctrl+Alt+B) toggles the top menu bar row.
    if (target?.isContentEditable) return
    event.preventDefault()
    appearance.menubar = !appearance.menubar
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
  releaseNy27Prefill = subscribeNy27TrackPrefill(() => {
    awaitingNy27Panel = true
    revealNy27Prefill()
  })
  window.addEventListener('keydown', onKeydown)
})

onBeforeUnmount(() => {
  releaseNy27Prefill?.()
  show.dispose()
  window.removeEventListener('keydown', onKeydown)
})

// Keep <html lang> in sync with the appearance language setting.
const stopLangWatch = appearance.$subscribe((_mutation, state) => {
  document.documentElement.lang = state.lang as LangId
})
onBeforeUnmount(stopLangWatch)
</script>