<template>
  <button
    v-ui-interaction
    :type="type"
    class="ui-button"
    :class="`ui-button--${variant}`"
    :disabled="disabled || busy"
    :aria-busy="busy || undefined"
    @click="$emit('click', $event)"
  >
    <span v-if="busy" class="ui-button__spinner" aria-hidden="true" />
    <slot />
  </button>
</template>

<script setup lang="ts">
import { vUIInteraction } from './interactions'

withDefaults(defineProps<{
  type?: 'button' | 'submit' | 'reset'
  variant?: 'default' | 'primary' | 'quiet' | 'danger'
  disabled?: boolean
  busy?: boolean
}>(), { type: 'button', variant: 'default', disabled: false, busy: false })
defineEmits<{ click: [event: MouseEvent] }>()
</script>
