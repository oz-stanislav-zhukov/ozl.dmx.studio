<template>
  <Teleport to="body">
    <div
      v-if="open"
      ref="menuEl"
      class="ui-context-menu"
      :style="popupStyle"
      role="menu"
      @click.stop
      @contextmenu.prevent.stop
    >
      <template v-for="(item, index) in items" :key="index">
        <div v-if="item === '-'" class="ui-context-menu__separator" role="separator" />
        <button
          v-else
          class="ui-context-menu__item"
          :class="{ 'ui-context-menu__item--danger': item.danger }"
          role="menuitem"
          @click="select(item)"
        >
          <UIIcon v-if="item.icon" :name="item.icon" :size="14" />
          {{ item.label }}
        </button>
      </template>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import UIIcon from './UIIcon.vue'

export interface ContextMenuItem {
  label: string
  icon?: string
  danger?: boolean
  action?: () => void
}

const props = defineProps<{
  items: Array<ContextMenuItem | '-'>
}>()

const open = ref(false)
const menuEl = ref<HTMLElement | null>(null)
const popupStyle = ref<Record<string, string>>({})
const anchor = { x: 0, y: 0 }

// Clamp using the REAL measured size with at least 6px viewport margins.
async function place() {
  await nextTick()
  const el = menuEl.value
  const rect = el?.getBoundingClientRect()
  const width = rect?.width ?? 200
  const height = rect?.height ?? 120
  const x = Math.max(6, Math.min(anchor.x, window.innerWidth - width - 6))
  const y = Math.max(6, Math.min(anchor.y, window.innerHeight - height - 6))
  popupStyle.value = { left: `${x}px`, top: `${y}px` }
}

function show(clientX: number, clientY: number) {
  anchor.x = clientX
  anchor.y = clientY
  popupStyle.value = { left: `${Math.max(6, clientX)}px`, top: `${Math.max(6, clientY)}px` }
  open.value = true
  void place()
}

function hide() {
  open.value = false
}

function select(item: ContextMenuItem) {
  hide()
  item.action?.()
}

function onPointerDown(event: PointerEvent) {
  if (!open.value) return
  const target = event.target as Node | null
  if (target && menuEl.value?.contains(target)) return
  hide()
}

function onKey(event: KeyboardEvent) {
  if (open.value && event.key === 'Escape') { event.stopPropagation(); hide() }
}

function close() { hide() }

onMounted(() => {
  window.addEventListener('pointerdown', onPointerDown)
  window.addEventListener('keydown', onKey, true)
  window.addEventListener('blur', hide)
  window.addEventListener('resize', close)
  document.addEventListener('scroll', close, true)
})
onBeforeUnmount(() => {
  window.removeEventListener('pointerdown', onPointerDown)
  window.removeEventListener('keydown', onKey, true)
  window.removeEventListener('blur', hide)
  window.removeEventListener('resize', close)
  document.removeEventListener('scroll', close, true)
})

defineExpose({ show, hide })
</script>