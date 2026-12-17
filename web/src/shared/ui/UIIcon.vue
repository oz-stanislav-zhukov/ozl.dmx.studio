<template>
  <i
    class="bi ui-icon"
    :class="`bi-${icons[name] ?? name}`"
    :style="size === undefined ? undefined : { fontSize: `${size}px` }"
    aria-hidden="true"
  />
</template>

<script setup lang="ts">
defineProps<{ name: string; size?: number }>()

// Stable names also accept Bootstrap's own names, e.g. "search".
const icons: Record<string, string> = {
  folder: 'folder', file: 'file-earmark-text', code: 'code-slash',
  chevron: 'chevron-right', close: 'x-lg', refresh: 'arrow-clockwise',
  arrow: 'arrow-right', check: 'check-lg', warning: 'exclamation-triangle',
  lock: 'lock', terminal: 'terminal', wrap: 'text-wrap', split: 'layout-sidebar',
  settings: 'gear', keyboard: 'keyboard', play: 'play-fill', stop: 'stop-fill',
  skip: 'skip-forward-fill', music: 'music-note-beamed', list: 'list-ul',
  plus: 'plus-lg', trash: 'trash', gear: 'gear', info: 'info-circle',
  palette: 'palette', globe: 'globe2', eye: 'eye', wave: 'activity', sparkles: 'stars',
}
</script>
