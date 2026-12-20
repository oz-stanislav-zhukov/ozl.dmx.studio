<template>
  <span class="order-track" :class="tone" role="status" v-tippy="{ content: hint, theme: 'ozl' }" data-order-track>
    <UIIcon :name="icon" :size="11" /><span>{{ text }}</span>
    <i v-if="share !== undefined" :style="{ transform: `scaleX(${share})` }" aria-hidden="true" />
  </span>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import UIIcon from '../../shared/ui/UIIcon.vue'
import { useMusicCopy } from './music'
import { useNy27OrdersCopy } from './ny27OrdersCopy'
import type { OrderTrack } from './ny27OrdersApi'

const props = defineProps<{ track?: OrderTrack }>()
const music = useMusicCopy()
const { copy } = useNy27OrdersCopy()
const state = computed(() => !props.track || props.track.expired ? 'none' : props.track.state)
const looks = {
  none: ['quiet', 'dash-circle'], searching: ['busy', 'search'], downloading: ['busy', 'download'],
  uploading: ['busy', 'upload'], analyzing: ['warm', 'activity'], importing: ['warm', 'box-arrow-in-down'],
  found: ['found', 'music-note-beamed'], missing: ['quiet', 'question-circle'], done: ['good', 'check2-all'],
  raw: ['warm', 'hourglass-split'], saved: ['warm', 'exclamation-circle'], listed: ['good', 'apple'], error: ['bad', 'x-circle'],
} as const
const atWork = ['searching', 'downloading', 'uploading', 'analyzing', 'importing']
const tone = computed(() => looks[state.value][0])
const icon = computed(() => looks[state.value][1])
const share = computed(() => ['downloading', 'uploading', 'analyzing'].includes(state.value) ? props.track!.progress : undefined)
const text = computed(() => copy.value.track[state.value] + (share.value ? ' ' + Math.round(share.value * 100) + '%' : ''))
const hint = computed(() => {
  const track = props.track
  const from = track?.source && state.value !== 'none' ? music.value[track.source] + ': ' + track.label : ''
  const other = track && !track.mine && atWork.includes(state.value) ? copy.value.otherDj : ''
  return [copy.value.trackHint[state.value], from, other].filter(Boolean).join('. ')
})
</script>

<style scoped lang="scss">
.order-track {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 20px;
  padding: 0 8px;
  overflow: hidden;
  border-radius: 10px;
  background: color-mix(in srgb, currentColor 13%, transparent);
  color: var(--color-text-secondary);
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  transition: color .2s, background-color .2s;

  &.busy { color: #519cff; }
  &.warm { color: #efb73e; }
  &.good { color: #14cb7b; }
  &.bad { color: #fa6868; }
  &.found { color: var(--color-accent); }

  > i:last-child:not(.bi) {
    position: absolute;
    inset: auto 0 0;
    height: 2px;
    background: currentColor;
    transform-origin: left;
    transition: transform .6s linear;
  }
  &.busy :deep(.bi-search) { animation: order-track-look 1.1s ease-in-out infinite alternate; }
}
@keyframes order-track-look { from { transform: translateX(-1px); opacity: .55; } to { transform: translateX(1px); } }
</style>
