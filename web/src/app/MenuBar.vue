<template>
  <header class="menubar">
    <span class="menubar__brand"><UIIcon name="sliders" :size="14" />{{ t('app.name') }}</span>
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
        class="menu__panel"
        :style="panelStyle"
        role="menu"
        @keydown.escape.prevent="close"
      >
        <template v-for="(item, index) in openMenu.items" :key="index">
          <div v-if="item === '-'" class="menu__separator" role="separator" />
          <button
            v-else
            type="button"
            class="menu__item"
            :class="{ 'menu__item--danger': item.danger }"
            role="menuitem"
            @click="pick(item)"
          >
            <UIIcon v-if="item.icon" :name="item.icon" :size="14" />
            {{ item.label }}
            <UIIcon v-if="item.check" name="check" :size="12" class="menu__check" />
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
import ShowToolbar from './ShowToolbar.vue'

type PanelId = 'overview' | 'console' | 'fixtures' | 'outputs' | 'audio' | 'monitor'

interface MenuItem {
  id: string
  label: string
  icon?: string
  check?: boolean
  danger?: boolean
}

const props = defineProps<{
  sidebar: boolean
  rail: boolean
  statusbar: boolean
  engineos: boolean
  active: string
}>()

const emit = defineEmits<{ action: [id: string] }>()
const { t } = useI18n()

const open = ref<string | null>(null)
const panelEl = ref<HTMLElement | null>(null)
const panelStyle = ref<Record<string, string>>({})
const anchor = ref({ left: 0, top: 0 })

const PANEL_IDS: PanelId[] = ['overview', 'console', 'fixtures', 'outputs', 'audio', 'monitor']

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
      { id: 'sidebar', label: t('menu.sidebar'), icon: 'split', check: props.sidebar },
      { id: 'rail', label: t('menu.rail'), icon: 'layout-sidebar', check: props.rail },
      { id: 'statusbar', label: t('menu.statusbar'), icon: 'layout-bottom', check: props.statusbar },
      { id: 'engineosToggle', label: t('menu.engineOsPage'), icon: 'vinyl', check: props.engineos },
      '-',
      ...PANEL_IDS.map(id => ({
        id: `panel:${id}`,
        label: t(`panels.${id}`),
        check: props.active === id,
      })) as MenuItem[],
      '-',
      { id: 'settings', label: t('menu.settings'), icon: 'settings' },
    ] as Array<MenuItem | '-'>,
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
      { id: 'shortcuts', label: t('menu.shortcuts'), icon: 'keyboard' },
      { id: 'about', label: t('menu.about'), icon: 'info' },
    ] as Array<MenuItem | '-'>,
  },
])

const openMenu = computed(() => menus.value.find(m => m.id === open.value) ?? null)

function close() {
  open.value = null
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
  close()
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
    close()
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