<template>
  <span class="ui-select-field" ref="rootEl">
    <button
      type="button"
      :id="id"
      v-bind="$attrs"
      class="ui-select-trigger"
      :class="{ 'ui-select-trigger--open': open }"
      :disabled="disabled"
      :aria-expanded="open"
      :aria-invalid="!!errorMessage || undefined"
      @click="toggle"
      @keydown="onKey"
    >
      <span class="ui-select-trigger__label">{{ currentLabel }}</span>
      <UIIcon name="chevron" :size="12" class="ui-select-field__icon" />
    </button>
    <Teleport to="body">
      <ul
        v-if="open"
        ref="menuEl"
        class="ui-select-menu"
        :style="popupStyle"
        role="listbox"
        :aria-invalid="!!errorMessage || undefined"
      >
        <li
          v-for="option in options"
          :key="option.value"
          role="option"
          :aria-selected="option.value === model"
          class="ui-select-menu__item"
          :class="{ 'ui-select-menu__item--active': option.value === model, 'ui-select-menu__item--disabled': option.disabled }"
          @click="pick(option)"
        >
          {{ option.label }}
        </li>
      </ul>
    </Teleport>
  </span>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount } from 'vue'
import UIIcon from './UIIcon.vue'

defineOptions({ inheritAttrs: false })

const props = withDefaults(defineProps<{
  id?: string
  disabled?: boolean
  errorMessage?: string
  options: Array<{ value: string; label: string; disabled?: boolean }>
}>(), {
  disabled: false,
  options: () => [],
})

const model = defineModel<string>({ required: true })

const rootEl = ref<HTMLElement>()
const menuEl = ref<HTMLElement>()
const popupStyle = ref<Record<string, string>>({})
const open = ref(false)

const currentLabel = computed(() => props.options.find((o) => o.value === model.value)?.label ?? model.value)

// Popup is teleported to body, so width follows the trigger (never 100% viewport)
// and both axes are clamped with 6px margins.
function place() {
  const root = rootEl.value
  if (!root) return
  const r = root.getBoundingClientRect()
  const width = Math.min(Math.max(r.width, 120), window.innerWidth - 12)
  const maxHeight = Math.min(240, props.options.length * 30 + 8, window.innerHeight - 12)
  const left = Math.max(6, Math.min(r.left, window.innerWidth - width - 6))
  const flip = r.bottom + maxHeight + 4 > window.innerHeight
  const top = Math.max(6, flip ? r.top - maxHeight - 4 : r.bottom + 4)
  popupStyle.value = {
    position: 'fixed',
    zIndex: '4000',
    width: `${width}px`,
    maxWidth: `${width}px`,
    left: `${left}px`,
    top: `${top}px`,
    maxHeight: `${maxHeight}px`,
    overflowY: 'auto',
    overscrollBehaviorY: 'contain',
    margin: '0',
  }
}

function toggle() {
  if (props.disabled) return
  if (open.value) { open.value = false; return }
  place()
  open.value = true
}

function pick(option: { value: string; disabled?: boolean }) {
  if (option.disabled) return
  model.value = option.value
  open.value = false
  rootEl.value?.querySelector('button')?.focus({preventScroll:true})
}

function onKey(event: KeyboardEvent) {
  if (event.key === 'Escape') { open.value = false; return }
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    if (!open.value) { place(); open.value = true; return }
    const idx = props.options.findIndex((o) => o.value === model.value)
    const next = event.key === 'ArrowDown' ? Math.min(props.options.length - 1, idx + 1) : Math.max(0, idx - 1)
    if (props.options[next] && !props.options[next]!.disabled) model.value = props.options[next]!.value
  }
}

function onDocPointerDown(event: PointerEvent) {
  if (!open.value) return
  const target = event.target as Node | null
  if (rootEl.value && target && !rootEl.value.contains(target) && !menuEl.value?.contains(target)) open.value = false
}

function onEscape(event: KeyboardEvent) {
  if (open.value && event.key === 'Escape') { event.stopPropagation(); open.value = false }
}

// Outside scrolling or a resize can detach the fixed popup from its trigger.
function close() { open.value = false }

function onDocumentScroll(event: Event) {
  if (!open.value) return
  const target = event.target
  // Capture also sees the teleported list's own scrolling.
  if (target instanceof Node && menuEl.value?.contains(target)) return
  close()
}

onMounted(() => {
  document.addEventListener('pointerdown', onDocPointerDown)
  window.addEventListener('keydown', onEscape, true)
  window.addEventListener('resize', close)
  document.addEventListener('scroll', onDocumentScroll, true)
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onDocPointerDown)
  window.removeEventListener('keydown', onEscape, true)
  window.removeEventListener('resize', close)
  document.removeEventListener('scroll', onDocumentScroll, true)
})
</script>
