<template>
  <input
    class="bind-number" type="text" inputmode="decimal" :value="shown" :placeholder="placeholder" :aria-label="label"
    @change="commit" @keydown.enter="commit"
  >
</template>

<script setup lang="ts">
import { computed } from 'vue'

// Whole bytes, or seconds kept as milliseconds. Empty is allowed only with a placeholder.
const props = defineProps<{ modelValue: number | null; max: number; seconds?: boolean; placeholder?: string; label: string }>()
const emit = defineEmits<{ 'update:modelValue': [value: number | null] }>()
const shown = computed(() => props.modelValue === null ? '' : String(props.seconds ? props.modelValue / 1000 : props.modelValue))

function commit(event: Event) {
  const input = event.target as HTMLInputElement
  const text = input.value.trim().replace(',', '.')
  const value = Number(text)
  if (!text && props.placeholder) emit('update:modelValue', null)
  else if (text && Number.isFinite(value)) {
    emit('update:modelValue', Math.max(0, Math.min(props.max, Math.round(props.seconds ? value * 1000 : value))))
  }
  requestAnimationFrame(() => { input.value = shown.value })
}
</script>
