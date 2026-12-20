<template>
  <div class="music-pick" role="group" :aria-label="copy.primary">
    <button v-for="id in players" :key="id" type="button" :aria-pressed="id === modelValue"
      @click="$emit('pick', id)">
      <svg v-if="id === 'tidal'" width="16" height="12" viewBox="0 0 24 16" fill="currentColor" aria-hidden="true">
        <path d="M0 4l4-4 4 4-4 4zM8 4l4-4 4 4-4 4zM16 4l4-4 4 4-4 4zM8 12l4-4 4 4-4 4z"/>
      </svg>
      <UIIcon v-else-if="id === 'apple'" name="apple" :size="13" />
      <span v-else aria-hidden="true" class="music-vk">VK</span>
      {{ copy[id] }}
    </button>
  </div>
</template>
<script setup lang="ts">
import UIIcon from '../../shared/ui/UIIcon.vue'
import { players, useMusicCopy, type Player } from './music'
defineProps<{ modelValue: Player }>()
defineEmits<{pick: [id: Player]}>()
const copy = useMusicCopy()
</script>
<style scoped lang="scss">
.music-pick {
  display: inline-flex; gap: 2px; padding: 2px; border-radius: 7px;
  background: var(--color-editor-bg); border: 1px solid var(--color-border-subtle);
  button {
    display: flex; align-items: center; gap: 6px; height: 25px; padding: 0 10px;
    font: inherit; font-size: 12px; white-space: nowrap; color: var(--color-text-secondary);
    background: none; border: 0; border-radius: 5px; cursor: pointer;
    &:hover { color: var(--color-text-strong); background: var(--color-block); }
    &[aria-pressed=true] { background: var(--ui-control-selected-bg); color: var(--ui-control-selected-text); font-weight: 600; }
    &:focus-visible { outline: 2px solid var(--color-accent); }
  }
}
.music-vk { background: #087ef5; color: white; font-weight: 800; letter-spacing: -.4px; padding: 3px 2px; border-radius: 4px; font-size: 9px; line-height: 1; }
</style>
