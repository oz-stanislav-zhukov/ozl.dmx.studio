<template>
  <header class="menubar">
    <span class="menubar__brand">
      <svg
        class="menubar__mark"
        width="16"
        height="16"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        stroke-width="1.55"
        stroke-linecap="round"
        aria-hidden="true"
        focusable="false"
      >
        <path d="M3.24 10.75a5.5 5.5 0 0 1 7.51-7.51" />
        <path class="menubar__mark-accent" d="M12.76 5.25a5.5 5.5 0 0 1-7.51 7.51 M6.1 9.9 9.9 6.1 M7.85 6.85l1.5 1.5" />
      </svg>
      {{ t('app.name') }}
    </span>
    <nav class="menubar__menus">
      <div
        v-for="menu in menus"
        :key="menu.id"
        class="menu"
        @mouseenter="onHover(menu.id)"
      >
        <button
          type="button"
          class="menu__trigger"
          :data-menu="menu.id"
          :aria-expanded="open === menu.id"
          aria-haspopup="menu"
          :aria-controls="open === menu.id ? 'studio-command-menu' : undefined"
          @keydown.down.prevent="openFocused(menu.id, false)"
          @keydown.up.prevent="openFocused(menu.id, true)"
          @click="toggle(menu.id)"
        >
          {{ menu.label }}
        </button>
      </div>
    </nav>
    <ShowToolbar />

    <!-- Panel is teleported to body: never clipped by menubar overflow. -->
    <Teleport to="body">
      <div
        v-if="openMenu"
        ref="panelEl"
        id="studio-command-menu"
        class="menu__panel studio-menu"
        :style="panelStyle"
        role="menu"
        :aria-label="openMenu.label"
        @keydown="onPanelKey"
      >
        <template v-for="(item, index) in openMenu.items" :key="index">
          <div v-if="item === '-'" class="menu__separator" role="separator" />
          <div v-else-if="typeof item === 'string'" class="studio-menu__caption" role="presentation">{{ t('workbench.' + item) }}</div>
          <button
            v-else
            type="button"
            class="menu__item"
            :class="{ 'menu__item--danger': item.danger }"
            :role="item.check === undefined ? 'menuitem' : item.id.startsWith('panel:') ? 'menuitemradio' : 'menuitemcheckbox'"
            :aria-checked="item.check"
            @click="pick(item)"
          >
            <UIIcon v-if="item.icon" :name="item.icon" :size="14" />
            <span class="studio-menu__label">{{ item.label }}</span>
            <kbd v-if="item.shortcut" class="studio-menu__shortcut">{{ item.shortcut }}</kbd>
            <UIIcon v-if="item.check" name="check" :size="13" class="menu__check" />
          </button>
        </template>
      </div>
    </Teleport>
  </header>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import UIIcon from '../shared/ui/UIIcon.vue'
import { useManualStrings } from '../i18n/manualFixtures'
import { ny27Copy, ny27Icon } from '../components/ny27/ny27'
import { lightLooksCopy } from '../i18n/lightLooks'
import ShowToolbar from './ShowToolbar.vue'
import './workspace-menu.scss'

type PanelId = 'engineos' | 'overview' | 'console' | 'fixtures' | 'looks' | 'outputs' | 'audio' | 'monitor' | 'manualfixtures' | 'ny27'
type MenuEntry = MenuItem | '-' | 'pages' | 'layout'

interface MenuItem {
  id: string
  label: string
  icon?: string
  check?: boolean
  danger?: boolean
  shortcut?: string
}

const props = defineProps<{
  sidebar: boolean
  rail: boolean
  statusbar: boolean
  menubar: boolean
  active: string
}>()

const emit = defineEmits<{ action: [id: string] }>()
const { t, locale } = useI18n()
const manualCopy = useManualStrings()

const open = ref<string | null>(null)
const panelEl = ref<HTMLElement | null>(null)
const panelStyle = ref<Record<string, string>>({})
const anchor = ref({ left: 0, top: 0 })

const PANEL_IDS: PanelId[] = ['overview', 'engineos', 'console', 'fixtures', 'looks', 'outputs', 'audio', 'monitor', 'manualfixtures', 'ny27']
const panelIcons: Record<PanelId, string> = {
  overview: 'speedometer2', engineos: 'vinyl', console: 'sliders', fixtures: 'lamp', looks: 'stars',
  outputs: 'share', audio: 'music-note-beamed', monitor: 'display', manualfixtures: 'hand-index-thumb', ny27: ny27Icon,
}

const menus = computed(() => [
  {
    id: 'file',
    label: t('menu.file'),
    items: [
      { id: 'importShow', label: t('menu.importShow'), icon: 'folder' },
      { id: 'exportShow', label: t('menu.exportShow'), icon: 'file' },
      '-',
      { id: 'importProfile', label: t('menu.importProfile'), icon: 'plus' },
      { id: 'exportProfiles', label: t('menu.exportProfiles'), icon: 'code' },
    ] as Array<MenuItem | '-'>,
  },
  {
    id: 'edit',
    label: t('menu.edit'),
    items: [
      { id: 'revert', label: t('menu.revert'), icon: 'refresh', danger: true },
    ] as Array<MenuItem | '-'>,
  },
  {
    id: 'view',
    label: t('menu.view'),
    items: [
      'pages',
      ...PANEL_IDS.map(id => ({
        id: `panel:${id}`,
        label: id === 'manualfixtures' ? manualCopy.value.title
          : id === 'looks' ? lightLooksCopy(locale.value).title : id === 'ny27' ? ny27Copy(locale.value).title : t(id === 'engineos' ? 'panels.engineOs' : `panels.${id}`),
        icon: panelIcons[id],
        check: props.active === id,
      })),
      '-',
      'layout',
      { id: 'rail', label: t('workbench.navRail'), icon: 'layout-sidebar', shortcut: 'Ctrl+B', check: props.rail },
      { id: 'sidebar', label: t('workbench.patchSidebar'), icon: 'list-ul', check: props.sidebar },
      { id: 'statusbar', label: t('menu.statusbar'), icon: 'window-dock', check: props.statusbar },
      { id: 'menubar', label: t('menu.menubar'), icon: 'menu-app', shortcut: 'Ctrl+Shift+B', check: props.menubar },
      '-',
      { id: 'settings', label: t('menu.settings'), icon: 'settings', shortcut: 'Ctrl+,' },
    ] as MenuEntry[],
  },
  {
    id: 'tools',
    label: t('menu.tools'),
    items: [
      { id: 'jsonOutputs', label: t('menu.jsonOutputs'), icon: 'terminal' },
      { id: 'jsonPatch', label: t('menu.jsonPatch'), icon: 'terminal' },
      '-',
      { id: 'connection', label: t('menu.connection'), icon: 'share' },
      { id: 'refresh', label: t('menu.refresh'), icon: 'arrow-repeat' },
    ] as Array<MenuItem | '-'>,
  },
  {
    id: 'help',
    label: t('menu.help'),
    items: [
      { id: 'guide', label: t('guide.menu'), icon: 'book' },
      { id: 'shortcuts', label: t('menu.shortcuts'), icon: 'keyboard' },
      { id: 'about', label: t('menu.about'), icon: 'info' },
    ] as Array<MenuItem | '-'>,
  },
])

const openMenu = computed(() => menus.value.find(m => m.id === open.value) ?? null)

function close(restoreFocus = false) {
  const id = open.value
  open.value = null
  if (id && restoreFocus) document.querySelector<HTMLElement>(`[data-menu="${id}"]`)?.focus()
}

async function openFocused(id: string, last = false) {
  open.value = id
  anchorTo(id)
  await nextTick()
  place()
  const items = panelEl.value?.querySelectorAll<HTMLButtonElement>('button.menu__item')
  if (items?.length) items[last ? items.length - 1 : 0]?.focus()
}

function onPanelKey(event: KeyboardEvent) {
  const items = Array.from(panelEl.value?.querySelectorAll<HTMLButtonElement>('button.menu__item') ?? [])
  if (!items.length) return
  const index = items.indexOf(document.activeElement as HTMLButtonElement)
  if (event.key === 'Tab') { close(true); return }
  if (event.key === 'Home') items[0]?.focus()
  else if (event.key === 'End') items.at(-1)?.focus()
  else if (event.key === 'ArrowDown') items[(index + 1) % items.length]?.focus()
  else if (event.key === 'ArrowUp') items[(index - 1 + items.length) % items.length]?.focus()
  else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    const direction = event.key === 'ArrowRight' ? 1 : -1
    const index = menus.value.findIndex(menu => menu.id === open.value)
    void openFocused(menus.value[(index + direction + menus.value.length) % menus.value.length]!.id)
  } else return
  event.preventDefault()
}

function place() {
  const r = panelEl.value?.getBoundingClientRect()
  const width = r?.width ?? 240
  const height = r?.height ?? 200
  const left = Math.max(6, Math.min(anchor.value.left, window.innerWidth - width - 6))
  let top = anchor.value.top
  if (top + height > window.innerHeight - 6) top = Math.max(6, window.innerHeight - height - 6)
  panelStyle.value = { left: `${left}px`, top: `${top}px` }
}

function anchorTo(menuId: string) {
  const trigger = document.querySelector<HTMLElement>(`[data-menu="${menuId}"]`)
  if (!trigger) return
  const r = trigger.getBoundingClientRect()
  anchor.value = { left: r.left, top: r.bottom + 4 }
}

function toggle(id: string) {
  if (open.value === id) { close(); return }
  if (document.activeElement?.matches(':focus-visible')) { void openFocused(id); return }
  open.value = id
  anchorTo(id)
  void nextTick(place)
}

function onHover(id: string) {
  // Hover-switch only while the menu bar is engaged.
  if (open.value !== null && open.value !== id) {
    open.value = id
    anchorTo(id)
    void nextTick(place)
  }
}

function pick(item: MenuItem) {
  close(true)
  emit('action', item.id)
}

function onDocPointerDown(event: PointerEvent) {
  if (open.value === null) return
  const target = event.target as HTMLElement | null
  if (target?.closest('.menu') || target?.closest('.menu__panel')) return
  close()
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && open.value !== null) {
    event.stopPropagation()
    event.preventDefault()
    close(true)
  }
}

onMounted(() => {
  document.addEventListener('pointerdown', onDocPointerDown)
  window.addEventListener('keydown', onKeydown, true)
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onDocPointerDown)
  window.removeEventListener('keydown', onKeydown, true)
})
</script>