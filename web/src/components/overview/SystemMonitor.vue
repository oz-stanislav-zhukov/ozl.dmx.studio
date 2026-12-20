<template>
  <section class="ov-card ov-system">
    <header>
      <h2>{{ sys?.model || t('overview.system') }}</h2>
      <a v-if="consoleURL" v-tippy="{ content: t('overview.consoleHint'), theme: 'ozl' }" class="ov-link" :href="consoleURL" target="_blank" rel="noopener">
        {{ t('overview.console') }}<UIIcon name="box-arrow-up-right" :size="12" />
      </a>
    </header>
    <p v-if="!sys" class="ov-empty">{{ systemError || t('overview.systemUnavailable') }}</p>
    <template v-else>
      <dl class="ov-system__gauges">
        <div v-for="item in gauges" :key="item.key">
          <dt>{{ t(item.label) }}</dt>
          <dd><strong>{{ item.value }}</strong></dd>
          <dd class="ov-bar" aria-hidden="true"><i :style="{ '--part': Math.min(1, Math.max(0, item.part ?? 0)) }" /></dd>
          <dd class="ov-system__note">{{ item.note }}</dd>
        </div>
      </dl>
      <dl class="ov-system__facts">
        <div v-for="item in facts" :key="item.key"><dt>{{ t(item.label) }}</dt><dd class="is-selectable">{{ item.value }}</dd></div>
      </dl>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import UIIcon from '../../shared/ui/UIIcon.vue'
import type { useShowStore } from '../../stores/show'

// Operator system monitor: real helper system stats only, gated by a fresh
// link (connected) and ageMs <= 6000. Missing values render as n/a, never
// invented. Read-only: no remote destructive controls here.
const props = defineProps<{ show: ReturnType<typeof useShowStore> }>()
const show = props.show
const { t } = useI18n()

const rawSystem = computed(() => show.status?.system ?? null)
const systemError = computed(() => rawSystem.value?.error ?? '')

const sys = computed(() => {
  const s = rawSystem.value
  if (!show.connected || !s || !s.available) return null
  if (!Number.isFinite(s.ageMs) || s.ageMs < 0 || s.ageMs > 6000) return null
  return s
})

// Built-in EngineX Console link, offered only when the bridge reports it.
// Opens in a new tab; the operator needs their own access code from the
// deck screen. No fake play/pause APIs are claimed anywhere here.
const consoleURL = computed(() => {
  const info = show.bridgeInfo as { consoleURL?: string } | null
  return info?.consoleURL ?? ''
})

const na = () => t('common.na')

function formatBytes(bytes?: number): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return na()
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`
  if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(0)} MB`
  return `${(bytes / 1e3).toFixed(0)} KB`
}

function formatDuration(sec?: number): string {
  if (sec == null || !Number.isFinite(sec) || sec < 0) return na()
  const total = Math.floor(sec)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${m}:${String(s).padStart(2, '0')}`
}

function formatPercent(value?: number, digits = 0): string {
  if (value == null || !Number.isFinite(value)) return na()
  return `${value.toFixed(digits)}%`
}

const known = (value?: number | null): value is number => value != null && Number.isFinite(value)
const used = (free?: number, total?: number) => known(free) && known(total) && total > 0 ? 1 - free / total : null
const gauges = computed(() => {
  const s = sys.value
  if (!s) return []
  const memory = used(s.memoryAvailableBytes, s.memoryTotalBytes), disk = used(s.diskFreeBytes, s.diskTotalBytes)
  return [
    { key: 'cpu', label: 'overview.cpu', part: known(s.cpuPercent) ? s.cpuPercent / 100 : null, value: formatPercent(s.cpuPercent),
      note: t('overview.loadNote', { n: known(s.load1) ? s.load1.toFixed(2) : na() }) },
    { key: 'temperature', label: 'overview.temperature', part: known(s.temperatureC) ? s.temperatureC / 100 : null,
      value: known(s.temperatureC) ? Math.round(s.temperatureC) + ' °C' : na(), note: '' },
    { key: 'memory', label: 'overview.memory', part: memory, value: formatPercent(memory === null ? undefined : memory * 100),
      note: t('overview.freeOf', { free: formatBytes(s.memoryAvailableBytes), total: formatBytes(s.memoryTotalBytes) }) },
    { key: 'disk', label: 'overview.disk', part: disk, value: formatPercent(disk === null ? undefined : disk * 100),
      note: t('overview.freeOf', { free: formatBytes(s.diskFreeBytes), total: formatBytes(s.diskTotalBytes) }) },
  ]
})
const facts = computed(() => {
  const s = sys.value
  return s ? [
    { key: 'version', label: 'overview.version', value: s.version ?? na() },
    { key: 'uptime', label: 'overview.uptime', value: formatDuration(s.uptimeSec) },
    { key: 'helperUptime', label: 'overview.helperUptime', value: formatDuration(s.helperUptimeSec) },
  ] : []
})
</script>