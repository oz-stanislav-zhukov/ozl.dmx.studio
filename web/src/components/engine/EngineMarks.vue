<template>
  <g ref="layer" pointer-events="none" aria-hidden="true">
    <!-- The whole-track overview, drawn like the console: a hot cue is a thin
         line, a saved loop a coloured band, both with a numbered tab below. -->
    <template v-if="mini">
      <g v-for="m in visible" :key="m.kind + m.slot" :fill="m.color" :stroke="m.color">
        <rect v-if="m.kind !== 'cue'" :x="m.x" :width="Math.max(0, m.end - m.x)" height="100" stroke="none" :fill-opacity="m.kind === 'active' ? .4 : .55" />
        <path :d="'M' + m.x + ' 0v100'" :stroke-width="m.kind === 'cue' ? 2 : 1.5" vector-effect="non-scaling-stroke" />
        <g v-if="m.tab" :transform="'translate(' + m.x + ' 100) ' + px" stroke="none">
          <path d="M-7 0L-4.5-12H4.5L7 0Z" />
          <rect x="-3.6" y="-10.4" width="7.2" height="8.4" rx="1" fill="#0a0b10" />
          <text y="-3.5" text-anchor="middle" font-size="7.5" font-weight="800" font-family="Segoe UI, sans-serif">{{ m.slot }}</text>
        </g>
      </g>
    </template>
    <g v-for="m in (mini ? [] : visible)" :key="m.kind + m.slot" :fill="m.color">
      <template v-if="m.kind !== 'cue'">
        <rect :x="m.x" :width="m.end - m.x" height="100" :opacity="m.kind === 'active' ? .29 : .12" />
        <rect :x="m.x" :width="m.end - m.x" :y="m.kind === 'active' ? 0 : 96" height="4" />
        <path :d="'M'+m.end+' 0v100'" :stroke="m.color" vector-effect="non-scaling-stroke" />
      </template>
      <path :d="'M'+m.x+' 0v100'" :stroke="m.color" stroke-width="1.5" vector-effect="non-scaling-stroke" />
      <g v-if="m.kind !== 'active'" :transform="'translate('+m.x+' '+(m.kind === 'cue' ? 0 : 100)+')'">
        <path v-if="mini" :d="m.kind === 'cue' ? 'M0 0h16L0 30Z' : 'M0 0h16L0 -30Z'" />
        <g v-else :transform="scale + (m.kind === 'cue' ? '' : ' translate(0 -10)')">
          <path d="M0 0H15L18 5L15 10H0Z" stroke="#080b12" stroke-width=".6" vector-effect="non-scaling-stroke" />
          <text x="7" y="7.4" transform="scale(1.45 1)" style="transform-origin:7px 0" text-anchor="middle" font-size="7" font-weight="800" :fill="ink(m.color)">{{ m.slot }}</text>
        </g>
      </g>
    </g>
  </g>
</template>
<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref } from 'vue'
import type { DeckMark } from '../../services/engineMedia'
import { tileX, type Tile } from '../../services/laneMotion'
const props = defineProps<{ items?: DeckMark[]; duration?: number; tile?: Tile | null; mini?: boolean }>()
const layer = ref<SVGGElement>()
const scale = ref('scale(1 1)')
const px = ref('scale(1 1)')
let observer: ResizeObserver | undefined
onMounted(() => {
  const svg = layer.value?.ownerSVGElement
  if (!svg) return
  observer = new ResizeObserver(([entry]) => {
    if (!entry) return
    const { width, height } = entry.contentRect
    if (width && height) px.value = 'scale(' + svg.viewBox.baseVal.width / width + ' ' + svg.viewBox.baseVal.height / height + ')'
    if (width && height) scale.value = 'scale(' + svg.viewBox.baseVal.width / width + ' ' + 170 / height + ')'
  })
  observer.observe(svg)
})
onBeforeUnmount(() => observer?.disconnect())
const visible = computed(() => {
  const { tile, duration, items } = props
  if (!items || (!tile && !duration)) return []
  const x = (ms: number) => tile ? tileX(tile, ms) : ms / duration!
  // A loop saved on the same pad as a cue shares the cue's tab.
  const cues = new Set(items.filter(m => m.kind === 'cue').map(m => m.slot))
  return items.map(m => ({ ...m, x: x(m.ms), end: x(m.endMs), tab: m.kind === 'cue' || m.kind === 'saved' && !cues.has(m.slot) }))
    .filter(m => m.end >= 0 && m.x <= (tile?.width ?? 1000))
    .sort((a,b) => Number(a.kind === 'cue') - Number(b.kind === 'cue'))
})
function ink(color: string) {
  const n = parseInt(color.slice(1), 16)
  return (n >> 16) * .299 + ((n >> 8) & 255) * .587 + (n & 255) * .114 > 140 ? '#070912' : 'white'
}
</script>
