<template>
  <aside class="sidebar">
    <div class="sidebar__section">{{ t('fixtures.title') }}</div>
    <div class="sidebar__scroll">
      <button
        v-if="common"
        type="button"
        class="tree__universe tree__common"
        :class="{ 'tree__common--selected': selected === null }"
        :aria-pressed="selected === null"
        @click="$emit('common')"
      >
        <UIIcon name="shuffle" :size="12" />
        <span class="tree__universe__label">{{ common }}</span>
      </button>
      <template v-for="group in groups" :key="group.universe">
        <button
          type="button"
          class="tree__universe"
          :class="{ 'tree__universe--collapsed': collapsed.has(group.universe) }"
          @click="toggleGroup(group.universe)"
        >
          <UIIcon name="chevron" :size="12" />
          <span class="tree__universe__label">U{{ group.universe }}</span>
          <span class="tree__badge">{{ group.items.length }}</span>
        </button>
        <div v-if="!collapsed.has(group.universe)">
          <div
            v-for="item in group.items"
            :key="item.index"
            class="tree__item"
            :class="{ 'tree__item--selected': selected === item.index }"
            role="button"
            tabindex="0"
            @click="$emit('select', item.index)"
            @keydown.enter="$emit('select', item.index)"
            @keydown.shift.f10.prevent="onKeyboardContext($event, item.index)"
            @contextmenu.prevent="onItemContext($event, item.index)"
          >
            <UIIcon name="lamp" :size="12" />
            <span class="tree__item__name">{{ item.profile }}</span>
            <span class="tree__item__addr">{{ item.address }}</span>
          </div>
        </div>
      </template>
      <p v-if="!groups.length" class="sidebar__empty">{{ t('fixtures.empty') }}</p>
    </div>
    <UIContextMenu ref="contextMenu" :items="contextItems" />
  </aside>
</template>

<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import UIIcon from '../shared/ui/UIIcon.vue'
import UIContextMenu, { type ContextMenuItem } from '../shared/ui/UIContextMenu.vue'
import { useShowStore } from '../stores/show'

const props = defineProps<{ selected: number | null; common?: string }>()
const emit = defineEmits<{ select: [index: number]; edit: [index: number]; common: [] }>()

const { t } = useI18n()
const show = useShowStore()
const collapsed = reactive(new Set<number>())

const groups = computed(() => {
  const map = new Map<number, { universe: number; items: { index: number; profile: string; address: number }[] }>()
  show.draft.patch.forEach((fixture, index) => {
    const universe = Number(fixture.universe) || 0
    if (!map.has(universe)) map.set(universe, { universe, items: [] })
    map.get(universe)!.items.push({ index, profile: fixture.profile, address: Number(fixture.address) || 0 })
  })
  return Array.from(map.values()).sort((a, b) => a.universe - b.universe)
})

function toggleGroup(universe: number) {
  if (collapsed.has(universe)) collapsed.delete(universe)
  else collapsed.add(universe)
}

// Context menu: select / edit (opens fixtures panel with the inspector) /
// remove from the local draft only. Never hijacks editable text.
const contextMenu = ref<InstanceType<typeof UIContextMenu> | null>(null)
const contextIndex = ref(0)

const contextItems = computed<Array<ContextMenuItem | '-'>>(() => [
  {
    label: t('ctx.select'),
    icon: 'cursor',
    action: () => emit('select', contextIndex.value),
  },
  {
    label: t('ctx.edit'),
    icon: 'pencil',
    action: () => emit('edit', contextIndex.value),
  },
  '-',
  {
    label: t('ctx.removeLocal'),
    icon: 'trash',
    danger: true,
    action: () => show.removeFixture(contextIndex.value),
  },
])

function onItemContext(event: MouseEvent, index: number) {
  const target = event.target as HTMLElement | null
  if (target?.closest('input, textarea, [contenteditable], pre, code')) return
  contextIndex.value = index
  contextMenu.value?.show(event.clientX, event.clientY)
}

function onKeyboardContext(event: KeyboardEvent, index: number) {
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  contextIndex.value = index
  contextMenu.value?.show(rect.left, rect.bottom)
}
</script>