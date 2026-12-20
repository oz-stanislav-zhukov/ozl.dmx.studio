<template>
  <svg class="stage-spider" viewBox="0 0 64 106" width="84" height="139" aria-hidden="true">
    <defs>
      <radialGradient v-for="(ink, name) in INKS" :id="'stage-spider-' + name" :key="name">
        <stop offset="0" :stop-color="ink" stop-opacity=".9" /><stop offset=".35" :stop-color="ink" stop-opacity=".38" /><stop offset="1" :stop-color="ink" stop-opacity="0" />
      </radialGradient>
    </defs>
    <g :transform="flipped ? 'rotate(180 32 53.5)' : undefined">
    <path class="stage-spider__body" d="M3 19Q3 4 17 4Q26 4 32 10Q38 4 47 4Q61 4 61 19V96Q61 103 54 103H10Q3 103 3 96Z" />
    <circle
      v-for="lens in shown" :key="'halo' + lens.n" class="stage-spider__halo" :cx="lens.x + 8.5" :cy="lens.y + 7.5" r="44"
      :fill="`url(#stage-spider-${lens.ink})`" :opacity="lens.level"
    />
    <g v-for="lens in shown" :key="lens.n" :transform="`translate(${lens.x} ${lens.y})`">
      <rect class="stage-spider__glass" width="17" height="15" rx="1.5" />
      <rect width="17" height="15" rx="1.5" :fill="INKS[lens.ink]" :opacity="lens.level" />
      <path class="stage-spider__facets" d="M0 0 17 15M17 0 0 15M4 3.5h9v8H4z" />
      <ellipse cx="8.5" cy="7.5" rx="4.5" ry="4" fill="#fff" :opacity="lens.level * .75" />
    </g>
    </g>
    <text x="32" y="96">{{ address }}</text>
  </svg>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { SPIDER_ORDER } from './monitorData'

// LED Mini Spider as it stands on the floor: two legs of four square lenses,
// the second leg mounted the other way round. Levels are the sent values.
// flipped: hung upside down, the lenses turn, the address stays readable.
const props = defineProps<{ levels: readonly number[]; address: string; flipped?: boolean }>()
const INKS = { red: '#ff2a2a', green: '#12e67a', blue: '#2f5bff', white: '#eef4ff' }
const shown = computed(() => props.levels.map((level, n) => ({
  // The eye sees half the DMX value as much more than half the light.
  n, level: Math.sqrt(level), ink: SPIDER_ORDER[n % 4]!, x: n < 4 ? 10 : 37, y: 18 + 16.5 * (n < 4 ? n : 7 - n),
})))
</script>

<style scoped lang="scss">
.stage-spider {
  display: block;
  overflow: visible;
  &__body { fill: #16181f; stroke: #343844; }
  &__halo { mix-blend-mode: screen; pointer-events: none; }
  &__glass { fill: #080a0f; stroke: #3b404d; stroke-width: .8; }
  &__facets { fill: none; stroke: #fff; stroke-opacity: .22; stroke-width: .6; }
  text { fill: #eef0f5; font-size: 11px; font-weight: 700; text-anchor: middle; }
}
</style>
