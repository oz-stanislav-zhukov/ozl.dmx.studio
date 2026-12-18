<template>
  <ul class="monitor-slots" :class="{ 'monitor-slots--full': !showLabels }" :aria-label="label">
    <li
      v-for="cell in cells" :key="cell.address" class="monitor-slots__cell"
      :data-address="cell.address" :data-value="cell.value ?? undefined"
      :data-state="cell.value === null ? 'missing' : cell.value === 0 ? 'zero' : 'value'"
      :data-assigned="cell.assigned" :data-tone="channelTone(cell.label)"
      :style="cell.value ? { '--monitor-slot-level': cell.value / 255 } : undefined"
      :title="cell.label || t('slot', { n: formatAddress(cell.address) })"
    >
      <span aria-hidden="true" class="monitor-slots__address">{{ formatAddress(cell.address) }}</span>
      <strong aria-hidden="true" class="monitor-slots__value">{{ cell.value ?? t('noValue') }}</strong>
      <span v-if="showLabels && cell.label" class="monitor-slots__name" aria-hidden="true">{{ cell.label }}</span>
      <span class="sr-only">{{ cell.label
        ? t('slotWithLabel', { n: formatAddress(cell.address), label: cell.label, value: cell.value ?? t('missing') })
        : t('slotValue', { n: formatAddress(cell.address), value: cell.value ?? t('missing') }) }}</span>
      <span v-if="cell.value" class="monitor-slots__meter" aria-hidden="true" />
    </li>
  </ul>
</template>

<script setup lang="ts">
import { useMonitorI18n } from './monitorStrings'
import { formatAddress, type MonitorCell } from './monitorData'

defineProps<{ cells: readonly MonitorCell[]; label: string; showLabels?: boolean }>()
const { t } = useMonitorI18n()

function channelTone(label: string): 'red' | 'green' | 'blue' | 'white' | undefined {
  // Move, laser, effect and custom roles are not color channels.
  switch (label.trim().toLowerCase()) {
    case 'r':
    case 'red': return 'red'
    case 'g':
    case 'green': return 'green'
    case 'b':
    case 'blue': return 'blue'
    case 'w':
    case 'white': return 'white'
  }
}
</script>
