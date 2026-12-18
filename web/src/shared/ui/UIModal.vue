<template>
  <Teleport to="body">
    <div
      v-if="rendered"
      class="ui-modal-layer"
      :style="{ '--ui-modal-depth': depth, '--ui-modal-close-ms': `${CLOSE_MS}ms` }"
      :data-modal-id="id"
      :data-state="closing ? 'closing' : 'open'"
      :inert="!topmost"
      @pointerdown="startBackdrop"
      @pointerup="finishBackdrop"
      @pointercancel="cancelBackdrop"
      @click="backdrop"
    >
      <div class="ui-modal-backdrop" aria-hidden="true" />
      <section
        ref="panel"
        :id="panelId"
        class="ui-modal"
        :class="[`ui-modal--${size}`, { 'ui-modal--body-scroll': bodyScroll }]"
        :data-state="closing ? 'closing' : 'open'"
        role="dialog"
        :aria-modal="topmost ? true : undefined"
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
import { computed, ref, watch, onMounted, onBeforeUnmount, useId, nextTick } from 'vue'
import UIButton from './UIButton.vue'
import UIIcon from './UIIcon.vue'

export type UIModalCloseReason = 'escape' | 'backdrop' | 'close-button' | 'programmatic'

// Module-level stack shared by all modal instances (donor had a per-instance
// array, which broke stacking depth across different modals).
import { modalPanelId, openStack } from './modalStack'

const CLOSE_MS = 110

const props = withDefaults(defineProps<{
  id: string
  title: string
  open?: boolean
  defaultOpen?: boolean
  size?: 'sm' | 'md' | 'lg' | 'full'
  closeOnEscape?: boolean
  closeOnBackdrop?: boolean
  beforeClose?: (reason: UIModalCloseReason) => boolean
  showClose?: boolean
  bodyScroll?: boolean
  closeLabel?: string
}>(), {
  open: undefined,
  defaultOpen: false,
  size: 'md',
  closeOnEscape: true,
  closeOnBackdrop: true,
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
const requestedOpen = computed(() => props.open ?? localOpen.value)
const rendered = ref(false)
const closing = ref(false)
const instance = useId()
const depth = computed(() => Math.max(0, openStack.indexOf(instance)))
const topmost = computed(() => openStack.at(-1) === instance)
const titleId = `ui-modal-title-${instance}`
const panelId = modalPanelId(instance)
let restoreFocusTarget: HTMLElement | null = null
let closeTimer: ReturnType<typeof setTimeout> | undefined
let transition = 0

async function showDialog() {
  transition++
  clearTimeout(closeTimer)
  closing.value = false
  if (!openStack.includes(instance)) {
    restoreFocusTarget = document.activeElement instanceof HTMLElement ? document.activeElement : null
    openStack.push(instance)
  }
  rendered.value = true
  await nextTick()
  if (requestedOpen.value && topmost.value && !panel.value?.contains(document.activeElement)) {
    panel.value?.focus({ preventScroll: true })
  }
}

function popStack() {
  const index = openStack.indexOf(instance)
  if (index === -1) return
  const wasTop = topmost.value
  const target = restoreFocusTarget
  restoreFocusTarget = null
  openStack.splice(index, 1)
  if (!wasTop) return

  const next = openStack.at(-1)
  void nextTick(() => {
    if (openStack.at(-1) !== next) return
    const nextPanel = next ? document.getElementById(modalPanelId(next)) : null
    if (target?.isConnected && !target.closest('[inert]') && (!nextPanel || nextPanel.contains(target))) {
      target.focus({ preventScroll: true })
    }
    if (nextPanel && !nextPanel.contains(document.activeElement)) nextPanel.focus({ preventScroll: true })
  })
}

function beginClose(reason: UIModalCloseReason, notify: boolean) {
  if (!rendered.value || closing.value) return
  const revision = ++transition
  closing.value = true
  cancelBackdrop()
  const delay = document.documentElement.dataset.uiMotion === 'reduced' ? 0 : CLOSE_MS

  closeTimer = setTimeout(async () => {
    if (notify) {
      if (props.open === undefined) localOpen.value = false
      emit('update:open', false)
      await nextTick()
    }
    if (revision !== transition) return
    if (requestedOpen.value) {
      closing.value = false
      return
    }
    rendered.value = false
    closing.value = false
    popStack()
    emit('close', { id: props.id, reason })
  }, delay)
}

function requestClose(reason: UIModalCloseReason) {
  if (!topmost.value || !requestedOpen.value || closing.value || props.beforeClose?.(reason) === false) return
  beginClose(reason, true)
}

function onModalKey(event: KeyboardEvent) {
  if (!topmost.value || event.defaultPrevented || event.isComposing) return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    if (props.closeOnEscape && !event.repeat) requestClose('escape')
  } else if (event.key === 'Tab') {
    trapFocus(event)
  }
}

// Focus trap: cycle Tab within the top-most open modal.
function trapFocus(event: KeyboardEvent) {
  if (!panel.value) return
  const focusables = Array.from(panel.value.querySelectorAll<HTMLElement>(
    'button, [href], input, select, textarea, [contenteditable="true"], [tabindex]',
  )).filter(el => el.tabIndex >= 0 && !el.matches(':disabled') && !el.closest('[inert]') && el.getClientRects().length > 0)
  const active = document.activeElement
  const first = focusables[0]
  const last = focusables.at(-1)
  if (!first || !last || active === panel.value || !panel.value.contains(active)
      || (event.shiftKey ? active === first : active === last)) {
    event.preventDefault()
    const next = (event.shiftKey ? last : first) ?? panel.value
    next.focus({ preventScroll: true })
  }
}

let backdropPointer: { id: number; x: number; y: number } | undefined
let backdropReleased = false

function backdropHit(event: MouseEvent) {
  return event.target === event.currentTarget
    && document.elementFromPoint(event.clientX, event.clientY) === event.currentTarget
}

function startBackdrop(event: PointerEvent) {
  cancelBackdrop()
  if (topmost.value && props.closeOnBackdrop && !closing.value && event.isPrimary && event.button === 0 && backdropHit(event)) {
    backdropPointer = { id: event.pointerId, x: event.clientX, y: event.clientY }
    // The scrim itself is not a focus target. Keep the editor focused if
    // this click opens a discard confirmation instead of closing the panel.
    event.preventDefault()
  }
}

function finishBackdrop(event: PointerEvent) {
  const start = backdropPointer
  backdropReleased = !!start && start.id === event.pointerId && backdropHit(event)
    && Math.hypot(event.clientX - start.x, event.clientY - start.y) <= 10
}

function cancelBackdrop() {
  backdropPointer = undefined
  backdropReleased = false
}

function backdrop(event: MouseEvent) {
  const outsideClick = backdropReleased && event.button === 0 && backdropHit(event)
  cancelBackdrop()
  if (outsideClick && props.closeOnBackdrop) requestClose('backdrop')
}

watch(requestedOpen, (open) => {
  if (open) void showDialog()
  else beginClose('programmatic', false)
})

onMounted(() => {
  document.addEventListener('keydown', onModalKey)
  if (requestedOpen.value) void showDialog()
})

onBeforeUnmount(() => {
  transition++
  document.removeEventListener('keydown', onModalKey)
  clearTimeout(closeTimer)
  popStack()
})

defineExpose({ focus: () => panel.value?.focus() })
</script>
