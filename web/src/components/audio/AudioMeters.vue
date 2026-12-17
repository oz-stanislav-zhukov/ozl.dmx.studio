<template>
  <div v-if="audio && audio.available" class="ameters">
    <div v-for="row in rows" :key="row.key" class="ameters__row">
      <span class="ameters__label">{{ t(row.label) }}</span>
      <span
        class="ameters__track"
        role="meter"
        :aria-label="t(row.label)"
        :aria-valuemin="0"
        :aria-valuemax="100"
        :aria-valuenow="Math.round(fillOf(row) * 100)"
      >
        <span
          class="ameters__fill"
          :class="{ 'ameters__fill--hit': row.hit }"
          :style="{ width: (fillOf(row) * 100).toFixed(1) + '%' }"
        />
      </span>
      <span class="ameters__value">{{ valueText(row) }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import type { AudioStatus } from '../../services/types'

// Reusable compact VU meters for REAL audio values from the helper.
// Used by AudioPanel and Overview so both render identically.
// No simulated values: when audio is null or unavailable nothing renders.
const props = defineProps<{ audio: AudioStatus | null }>()
const { t } = useI18n()

type RowKey = 'level' | 'bass' | 'mid' | 'high' | 'hit'
interface MeterRow {
  key: RowKey
  label: string
  hit?: boolean
}

const rows: MeterRow[] = [
  { key: 'level', label: 'audio.level' },
  { key: 'bass', label: 'audio.bass' },
  { key: 'mid', label: 'audio.mid' },
  { key: 'high', label: 'audio.high' },
  { key: 'hit', label: 'audio.hit', hit: true },
]

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(Number(v)) ? Number(v) : 0))
}

function valueOf(key: RowKey): number {
  return props.audio ? clamp01(props.audio[key]) : 0
}

// Level fill uses the same dBFS mapping as the history axis (-72..0 dB),
// keeping every meter and chart consistent with real data.
function fillOf(row: MeterRow): number {
  if (row.key === 'level' && props.audio) {
    const db = Number.isFinite(props.audio.dbFS) ? props.audio.dbFS : -120
    return Math.min(1, Math.max(0, (db + 72) / 72))
  }
  return valueOf(row.key)
}

function valueText(row: MeterRow): string {
  if (!props.audio) return t('common.na')
  if (row.key === 'level') {
    const db = props.audio.dbFS
    return Number.isFinite(db) ? `${db.toFixed(1)} dB` : t('common.na')
  }
  return `${Math.round(valueOf(row.key) * 100)}%`
}
</script>