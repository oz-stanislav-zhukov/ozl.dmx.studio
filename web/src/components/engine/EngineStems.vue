<template>
  <span v-if="stems" class="stem-strip">
    <span v-if="!stems.available" class="stem-off">STEMS OFF</span>
    <template v-else>
      <span v-for="(name, i) in names" :key="name" :style="{ '--stem': stems.channels[i]?.color || palette[i] }"
        :data-on="stems.channels[i]?.on ?? 'unknown'" :title="name + ' · ' + state(i)">
        {{ name }}{{ state(i) === '?' ? '?' : '' }}
      </span>
    </template>
  </span>
</template>
<script setup lang="ts">
import type { DeckStems } from '../../services/engineMedia'
const props = defineProps<{ stems?: DeckStems }>()
const names = ['Vocal', 'Melody', 'Bass', 'Drums']
const palette = ['#54e5ed', '#da89ff', '#ffac53', '#84ef77']
function state(i: number) {
  const on = props.stems?.channels[i]?.on
  return on == null ? '?' : on ? 'ON' : 'OFF'
}
</script>
<style scoped>
.stem-strip { display:flex; gap:3px; font-size:10px; line-height:14px; font-weight:600; white-space:nowrap; }
.stem-strip span { padding:0 4px; border-radius:3px; color:#a7b0be; background:#232630; }
.stem-strip [data-on=true] { color:var(--stem); background:color-mix(in srgb,var(--stem) 18%,#0b0c10); }
.stem-strip [data-on=false] { color:#9399a5; text-decoration:line-through; }
.stem-strip .stem-off { color:#8991a0; background:none; font-size:9px; }
@media(max-width:1050px) { .stem-strip span[data-on] { padding:0 2px; font-size:9px; } }
</style>
