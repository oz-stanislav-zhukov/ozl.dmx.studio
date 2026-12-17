<template>
  <div class="ui-tab-strip" :class="`ui-tab-strip--${variant}`">
    <div class="ui-tab-strip__viewport" role="tablist" :aria-label="label" @keydown="keyboard">
      <UIButton
        v-for="item in items"
        :key="item.id"
        class="ui-tab-strip__tab"
        variant="quiet"
        role="tab"
        :data-tab-id="item.id"
        :aria-selected="modelValue === item.id"
        :aria-controls="item.panelId"
        :tabindex="modelValue === item.id ? 0 : -1"
        :disabled="item.disabled"
        @click="select(item.id)"
      >
        <UIIcon v-if="item.icon" :name="item.icon" :size="14" />{{ item.label }}
      </UIButton>
    </div>
  </div>
</template>

<script setup lang="ts">
import UIButton from './UIButton.vue'
import UIIcon from './UIIcon.vue'

const props = withDefaults(defineProps<{
  items: { id: string; label: string; icon?: string; disabled?: boolean; panelId?: string }[]
  modelValue: string
  label: string
  variant?: 'document' | 'tool' | 'form'
}>(), {
  variant: 'document',
})

const emit = defineEmits<{ 'update:modelValue': [id: string] }>()

function select(id: string) {
  const item = props.items.find(item => item.id === id)
  if (item && !item.disabled) emit('update:modelValue', id)
}

function keyboard(event: KeyboardEvent) {
  const items = props.items.filter(item => !item.disabled)
  if (!items.length) return
  const focused = (event.target as HTMLElement).dataset.tabId ?? props.modelValue
  const index = Math.max(0, items.findIndex(item => item.id === focused))
  const target = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
    : event.key === 'ArrowRight' ? (index + 1) % items.length
    : event.key === 'ArrowLeft' ? (index - 1 + items.length) % items.length : undefined
  if (target === undefined) return
  event.preventDefault()
  const id = items[target]!.id
  ;(event.currentTarget as HTMLElement).querySelector<HTMLElement>(`[data-tab-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true })
  select(id)
}
</script>
