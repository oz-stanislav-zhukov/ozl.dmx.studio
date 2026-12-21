<template>
  <div class="pads">
    <div v-for="(bank, i) in banks" :key="i" class="bank" :aria-label="'Deck ' + (i + 1)">
      <template v-if="bank">
        <span class="mode" :class="{ second: bank.second }">{{ names[bank.mode] ?? bank.mode.replaceAll('_', ' ') }}</span>
        <span v-for="(pad, j) in bank.cells" :key="j" class="pad" :class="{ lit: pad.active }"
          :style="{ '--ink': pad.color || undefined }" :title="pad.label">
          {{ pad.label }}
        </span>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { deckPads } from '../../services/engineMixer'
defineProps<{ banks: NonNullable<ReturnType<typeof deckPads>> }>()
const names: Record<string, string> = {
  CUES: 'Hot Cue', LOOPS: 'Saved Loop', AUTO: 'Auto Loop', ROLL: 'Roll', STEMS: 'Stems',
}
</script>

<style scoped>
.pads, .bank { display: grid; gap: 4px; min-width: 0; }
.bank { min-height: 24px; }
.pads {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  padding: 4px 8px;
  background: #101218;
  font: 600 11px/24px 'Segoe UI', sans-serif;
}
.bank { grid-template-columns: repeat(4, minmax(0, 1fr)) 72px; }
.bank + .bank { grid-template-columns: 72px repeat(4, minmax(0, 1fr)); }
.bank:first-child .mode { order: 1; }
.pad, .mode {
  min-width: 0;
  text-align: center;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  border-radius: 4px;
  padding: 0 3px;
}
.mode {
  background: #242936;
  color: #d0d9e7;
  font-size: 10px;
  text-transform: uppercase;
  box-shadow: inset 0 -2px #879bb4;
}
.second { box-shadow: inset 0 2px #879bb4; }
.pad {
  --ink: #303541;
  background: #161a22;
  box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--ink) 78%, transparent);
}
.lit { background: color-mix(in srgb, var(--ink) 36%, #111522); color: white; }
</style>
