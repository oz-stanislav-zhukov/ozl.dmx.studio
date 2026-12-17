<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="ui-modal-layer"
      :style="{ '--ui-modal-depth': depth }"
      :data-state="closing ? 'closing' : 'open'"
      @pointerdown="startBackdrop"
      @pointerup="finishBackdrop"
      @pointercancel="cancelBackdrop"
      @click="backdrop"
      @keydown.escape="onEscape"
      @keydown.tab="trapFocus"
    >
      <div class="ui-modal-backdrop" aria-hidden="true" />
      <section
        ref="panel"
        class="ui-modal"
        :class="[`ui-modal--${size}`, { 'ui-modal--body-scroll': bodyScroll }]"
        :data-state="closing ? 'closing' : 'open'"
        role="dialog"
        aria-modal="true"
        :aria-labelledby="titleId"
        tabindex="-1"
      >
        <header class="ui-modal__header">
          <h2 :id="titleId">
            <slot name="title">{{ title }}</slot>
          </h2>
          <UIButton
            v-if="showClose"
            variant="quiet"
            class="ui-modal__close"
            :aria-label="closeLabel"
            :disabled="closing"
            @click="requestClose('close-button')"
          >
            <UIIcon name="close" />
          </UIButton>
        </header>
        <div class="ui-modal__body">
          <slot />
        </div>
        <footer v-if="$slots.footer" class="ui-modal__footer">
          <slot name="footer" />
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { ref, watch, onMounted, onBeforeUnmount, useId, nextTick } from 'vue'
import UIButton from './UIButton.vue'
import UIIcon from './UIIcon.vue'

export type UIModalCloseReason = 'escape' | 'backdrop' | 'close-button' | 'programmatic'

// Module-level stack shared by all modal instances (donor had a per-instance
// array, which broke stacking depth across different modals).
import { openStack } from './modalStack'
let restoreFocusTarget: HTMLElement | null = null

const props = withDefaults(defineProps<{
  id: string
  title: string
  open?: boolean
  defaultOpen?: boolean
  size?: 'sm' | 'md' | 'lg' | 'full'
  closeOnEscape?: boolean
  closeOnBackdrop?: boolean
  showClose?: boolean
  bodyScroll?: boolean
  closeLabel?: string
}>(), {
  open: undefined,
  defaultOpen: false,
  size: 'md',
  closeOnEscape: true,
  closeOnBackdrop: false,
  showClose: true,
  bodyScroll: false,
  closeLabel: 'Close',
})

const emit = defineEmits<{
  'update:open': [open: boolean]
  close: [event: { id: string; reason: UIModalCloseReason }]
}>()

const panel = ref<HTMLElement | null>(null)
const localOpen = ref(props.defaultOpen)
const closing = ref(false)
const depth = ref(0)
const titleId = `ui-modal-title-${useId()}`
let closeTimer: ReturnType<typeof setTimeout> | undefined

const isOpen = () => props.open ?? localOpen.value

function pushStack() {
  if (!openStack.includes(props.id)) {
    restoreFocusTarget = document.activeElement as HTMLElement | null
    openStack.push(props.id)
  }
  depth.value = Math.max(0, openStack.length - 1)
}

function popStack() {
  const index = openStack.indexOf(props.id)
  if (index !== -1) openStack.splice(index, 1)
  if (restoreFocusTarget?.isConnected) {
    restoreFocusTarget.focus({ preventScroll: true })
    restoreFocusTarget = null
  }
  depth.value = Math.max(0, openStack.length - 1)
}

function changeOpen(value: boolean, reason?: UIModalCloseReason) {
  if (props.open === undefined) localOpen.value = value
  emit('update:open', value)
  if (!value && reason) emit('close', { id: props.id, reason })
}

function requestClose(reason: UIModalCloseReason) {
  if (closing.value) return
  closing.value = true
  closeTimer = setTimeout(() => {
    changeOpen(false, reason)
    closing.value = false
    popStack()
  }, 180)
}

function onEscape() {
  if (props.closeOnEscape && isOpen() && !closing.value && openStack[openStack.length-1] === props.id) requestClose('escape')
}

function onGlobalEscape(event: KeyboardEvent) {
  if(event.key === 'Escape' && !event.defaultPrevented) onEscape()
}

// Focus trap: cycle Tab within the top-most open modal.
function trapFocus(event: KeyboardEvent) {
  if (!panel.value || openStack[openStack.length - 1] !== props.id) return
  const focusables = Array.from(panel.value.querySelectorAll<HTMLElement>(
    'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
  )).filter(el => el.offsetParent !== null || el === document.activeElement)
  if (!focusables.length) return
  const first = focusables[0]!
  const last = focusables[focusables.length - 1]!
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first.focus()
  }
}

let backdropPointer: number | undefined
let backdropReleased = false
function startBackdrop(event: PointerEvent) {
  backdropPointer = event.isPrimary && event.button === 0 && event.target === event.currentTarget ? event.pointerId : undefined
  backdropReleased = false
}
function finishBackdrop(event: PointerEvent) {
  backdropReleased = event.pointerId === backdropPointer && event.target === event.currentTarget
}
function cancelBackdrop() { backdropPointer = undefined; backdropReleased = false }
function backdrop(event: MouseEvent) {
  const outsideClick = backdropReleased && event.target === event.currentTarget
  cancelBackdrop()
  if (outsideClick && props.closeOnBackdrop) requestClose('backdrop')
}

watch(() => props.open, async (open) => {
  if (open === undefined) return
  if (open) {
    clearTimeout(closeTimer)
    closing.value = false
    pushStack()
    await nextTick()
    panel.value?.focus({ preventScroll: true })
  } else {
    requestClose('programmatic')
  }
})

onMounted(async () => {
  document.addEventListener('keydown',onGlobalEscape)
  if (isOpen()) {
    pushStack()
    await nextTick()
    panel.value?.focus({ preventScroll: true })
  }
})

onBeforeUnmount(() => {
  document.removeEventListener('keydown',onGlobalEscape)
  clearTimeout(closeTimer)
  popStack()
})

defineExpose({ focus: () => panel.value?.focus() })
</script>
