<template>
  <span
    ref="viewport"
    class="eos-track-line"
    :class="{ 'eos-track-line--overflow': travel > 0 }"
    :style="motion"
    :title="text"
  >
    <span class="eos-track-line__motion"><span ref="ink" class="eos-track-line__ink">{{ text }}</span></span>
  </span>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'

const props = defineProps<{ text: string }>()
const viewport = ref<HTMLElement>()
const ink = ref<HTMLElement>()
const travel = ref(0)
const maskSpace = 12

// Neither the animated transform nor beat refreshes affect intrinsic text width.
function measure() {
  if (!viewport.value || !ink.value) return
  const overflow = ink.value.getBoundingClientRect().width - viewport.value.clientWidth
  travel.value = overflow > 1 ? Math.ceil(overflow + maskSpace) : 0
}

const motion = computed(() => ({
  '--eos-title-travel': -travel.value + 'px',
  '--eos-title-duration': Math.max(5.5, 2.6 + travel.value / 16).toFixed(2) + 's',
}))

let observer: ResizeObserver | undefined
onMounted(() => {
  measure()
  observer = new ResizeObserver(measure)
  if (viewport.value) observer.observe(viewport.value)
  if (ink.value) observer.observe(ink.value)
})
onBeforeUnmount(() => observer?.disconnect())
watch(() => props.text, measure, { flush: 'post' })
</script>

<style>
.eos-track-line {
  display: block;
  max-width: 100%;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
}

.eos-track-line__motion,
.eos-track-line__ink {
  display: inline-block;
  width: max-content;
  white-space: nowrap;
}

.eos-track-line--overflow {
  mask-image: linear-gradient(to right, transparent, #000 5px, #000 calc(100% - 7px), transparent);
}

.eos-track-line--overflow .eos-track-line__motion {
  padding-inline: 5px 7px;
  animation: eos-track-pan var(--eos-title-duration) ease-in-out infinite;
}

@keyframes eos-track-pan {
  0%, 13%, 100% { transform: translateX(0); }
  44%, 57% { transform: translateX(var(--eos-title-travel)); }
  89% { transform: translateX(0); }
}

@media (hover: hover) and (pointer: fine) {
  .eos__track-text:hover .eos-track-line--overflow .eos-track-line__motion {
    animation-play-state: paused;
  }
}

:root[data-ui-motion='reduced'] .eos-track-line--overflow {
  mask-image: linear-gradient(to right, #000 calc(100% - 9px), transparent);
}

:root[data-ui-motion='reduced'] .eos-track-line--overflow .eos-track-line__motion {
  padding-inline: 0;
  animation: none;
}
</style>
