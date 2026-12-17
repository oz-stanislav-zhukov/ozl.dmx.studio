<template>
  <Teleport to="body">
    <div class="ui-toast-host" :class="`ui-toast-host--${position}`" role="region" aria-label="Notifications">
      <div
        v-for="toast in toasts"
        :key="toast.id"
        class="ui-toast"
        :data-p="toast.severity"
      >
        <div class="ui-toast__content">
          <UIIcon v-if="toast.severity" :name="severityIcon[toast.severity]" class="ui-toast__icon" />
          <div class="ui-toast__text">
            <div v-if="toast.summary" class="ui-toast__summary">{{ toast.summary }}</div>
            <div v-if="toast.detail" class="ui-toast__detail">{{ toast.detail }}</div>
          </div>
          <button class="ui-toast__close" :aria-label="closeLabel" @click="dismiss(toast.id)">
            <UIIcon name="close" :size="12" />
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount } from 'vue'
import UIIcon from './UIIcon.vue'

export interface ToastItem {
  id: number
  severity?: 'info' | 'success' | 'warn' | 'error'
  summary?: string
  detail?: string
  duration?: number
}

const props = withDefaults(defineProps<{
  position?: 'top-right' | 'top-left' | 'bottom-right' | 'bottom-left'
  closeLabel?: string
}>(), {
  position: 'bottom-right',
  closeLabel: 'Close',
})

const toasts = ref<ToastItem[]>([])
let nextId = 1
const timers = new Map<number, ReturnType<typeof setTimeout>>()

const severityIcon: Record<string, string> = {
  info: 'warning',
  success: 'check',
  warn: 'warning',
  error: 'warning',
}

function show(toast: Omit<ToastItem, 'id'>) {
  const id = nextId++
  const item: ToastItem = { id, ...toast }
  toasts.value.push(item)
  const duration = toast.duration ?? 4000
  if (duration > 0) {
    timers.set(id, setTimeout(() => dismiss(id), duration))
  }
  return id
}

function dismiss(id: number) {
  const timer = timers.get(id)
  if (timer) {
    clearTimeout(timer)
    timers.delete(id)
  }
  toasts.value = toasts.value.filter(t => t.id !== id)
}

function clear() {
  for (const timer of timers.values()) clearTimeout(timer)
  timers.clear()
  toasts.value = []
}

onMounted(() => {
  ;(window as any).__uiToast = { show, dismiss, clear }
})

onBeforeUnmount(() => {
  clear()
  delete (window as any).__uiToast
})

defineExpose({ show, dismiss, clear })
</script>
