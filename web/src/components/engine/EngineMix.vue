<template>
  <dl class="mix" :class="{ 'mix--compact': compact }" :aria-label="t('engine.masterMix')">
    <div v-if="!compact" class="mix__level">
      <dt>{{ t('engine.masterMix') }}</dt>
      <dd class="mix__db">{{ audio && Number.isFinite(audio.dbFS) ? audio.dbFS.toFixed(1) : '--' }}<small>dB</small></dd>
      <dd class="mix__bar" role="meter" :aria-label="t('audio.level')" aria-valuemin="0" aria-valuemax="100" :aria-valuenow="Math.round(level * 100)"><i :style="{ '--part': level }" /></dd>
    </div>
    <div v-for="row in bands" :key="row.key" class="mix__band" :data-band="row.key">
      <dt>{{ t('audio.' + row.key) }}</dt>
      <dd v-if="!compact" class="mix__value">{{ audio ? Math.round(row.part * 100) + '%' : '--' }}</dd>
      <dd class="mix__bar" role="meter" :aria-label="t('audio.' + row.key)" aria-valuemin="0" aria-valuemax="100" :aria-valuenow="Math.round(row.part * 100)"><i :style="{ '--part': row.part }" /></dd>
    </div>
  </dl>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { AudioStatus } from '../../services/types'

// Real master mix readings of the helper: the full block, or four small bars
// for the keyboard's header.
const props = defineProps<{ audio: AudioStatus | null; compact?: boolean }>()
const { t } = useI18n()
const part = (value: unknown) => Math.min(1, Math.max(0, Number(value) || 0))
const level = computed(() => props.audio ? part(1 + props.audio.dbFS / 72) : 0)
const bands = computed(() => (['bass', 'mid', 'high', 'hit'] as const).map(key => ({ key, part: part(props.audio?.[key]) })))
</script>

<style scoped lang="scss">
.mix {
  --ink: var(--color-accent);
  display: grid;
  grid-template-columns: minmax(0, 1.5fr) repeat(4, minmax(0, 1fr));
  gap: 10px 28px;
  margin: 0;
  color: #9aa0ab;
  font-size: 12px;
  line-height: 16px;
  font-variant-numeric: tabular-nums;

  > div { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: end; gap: 8px 10px; min-width: 0; }
  dt { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  dd { margin: 0; }
  &__level dt { color: #e6e8ed; font-weight: 600; }
  &__db { color: #fff; font-size: 22px; font-weight: 700; letter-spacing: -.02em; line-height: 20px; }
  small { margin-left: 4px; color: #9aa0ab; font-size: 11px; font-weight: 500; letter-spacing: 0; }
  &__value { color: #e6e8ed; font-size: 13px; font-weight: 600; }
  [data-band='hit'] { --ink: var(--color-warning, #d9a441); }

  &__bar {
    grid-column: 1 / -1;
    height: 8px;
    overflow: hidden;
    border-radius: 99px;
    background: #ffffff14;
    i {
      display: block;
      height: 100%;
      border-radius: inherit;
      background: linear-gradient(to right, color-mix(in srgb, var(--ink) 55%, transparent), var(--ink));
      transform: translateX(calc((var(--part) - 1) * 100%));
      transition: transform .12s linear;
    }
  }
}

.mix--compact {
  flex: none;
  grid-template-columns: repeat(4, auto);
  gap: 18px;
  font-size: 11px;
  > div { grid-template-columns: auto 72px; align-items: center; gap: 8px; }
  .mix__bar { grid-column: auto; height: 6px; }
}

// Paper's accent is made for a light page; this block is always dark.
:root[data-theme='paper'] .mix { --ink: color-mix(in srgb, var(--color-accent) 74%, #fff); }
:root[data-theme='paper'] .mix [data-band='hit'] { --ink: var(--color-warning, #d9a441); }

@container eos-bottom (max-width: 900px) { .mix--compact > div { grid-template-columns: auto 40px; } .mix--compact { gap: 12px; } }
@container eos-bottom (max-width: 680px) {
  .mix--compact { display: none; }
  .mix { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px 16px; }
  .mix__level { grid-column: 1 / -1; }
}
</style>
