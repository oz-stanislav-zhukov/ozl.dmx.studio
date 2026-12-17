<template>
  <section class="sysmon">
    <div class="sysmon__head">
      <h2>{{ t('overview.system') }}</h2>
      <div class="sysmon__chips">
        <span
          v-for="item in readiness"
          :key="item.key"
          class="chip"
          :class="{ 'chip--on': item.ok }"
        >{{ t(item.label) }}: {{ item.ok ? t('common.yes') : t('common.no') }}</span>
        <a
          v-if="consoleURL"
          class="sysmon__console"
          :href="consoleURL"
          target="_blank"
          rel="noopener"
          v-tippy="{ content: t('overview.consoleHint'), theme: 'ozl' }"
        >
          <UIIcon name="box-arrow-up-right" :size="12" />
          {{ t('overview.console') }}
        </a>
      </div>
    </div>

    <div v-if="show.connectionError" class="notice sysmon__notice">
      <UIIcon name="warning" :size="13" />
      <span>{{ show.connectionError }}</span>
    </div>
    <div v-else-if="!sys" class="sysmon__empty">
      <UIIcon name="exclamation-circle" :size="14" />
      <span>{{ systemError || t('overview.systemUnavailable') }}</span>
    </div>
    <dl v-else class="sysmon__grid">
      <template v-for="cell in cells" :key="cell.key">
        <dt>{{ t(cell.label) }}</dt>
        <dd :class="{ 'is-selectable': cell.selectable }">{{ cell.value }}</dd>
      </template>
    </dl>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import UIIcon from '../../shared/ui/UIIcon.vue'
import { useShowStore } from '../../stores/show'

// Operator system monitor: real helper system stats only, gated by a fresh
// link (connected) and ageMs <= 6000. Missing values render as n/a, never
// invented. Read-only: no remote destructive controls here.
const show = useShowStore()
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
  return `${value.toFixed(digits)} %`
}

const cells = computed(() => {
  const s = sys.value
  if (!s) return []
  return [
    { key: 'cpu', label: 'overview.cpu', value: formatPercent(s.cpuPercent) },
    { key: 'load', label: 'overview.load', value: s.load1 != null && Number.isFinite(s.load1) ? s.load1.toFixed(2) : na() },
    { key: 'memory', label: 'overview.memory', value: `${formatBytes(s.memoryAvailableBytes)} / ${formatBytes(s.memoryTotalBytes)}` },
    { key: 'temperature', label: 'overview.temperature', value: s.temperatureC != null && Number.isFinite(s.temperatureC) ? `${s.temperatureC.toFixed(1)} °C` : na() },
    { key: 'disk', label: 'overview.disk', value: `${formatBytes(s.diskFreeBytes)} / ${formatBytes(s.diskTotalBytes)}` },
    { key: 'uptime', label: 'overview.uptime', value: formatDuration(s.uptimeSec) },
    { key: 'helperUptime', label: 'overview.helperUptime', value: formatDuration(s.helperUptimeSec) },
    { key: 'version', label: 'overview.version', value: s.version ?? na(), selectable: true },
    { key: 'model', label: 'overview.model', value: s.model ?? na(), selectable: true },
    { key: 'age', label: 'overview.dataAge', value: `${Math.round(s.ageMs)} ${t('status.ms')}` },
  ]
})

const readiness = computed(() => {
  const audio = show.audioView
  const clock = show.clockView
  return [
    { key: 'helper', label: 'overview.readyHelper', ok: show.connected },
    { key: 'audio', label: 'overview.readyAudio', ok: !!audio && audio.available && audio.state !== 'stale' },
    { key: 'dmx', label: 'overview.readyDmx', ok: show.status?.running === true },
    { key: 'clock', label: 'overview.readyClock', ok: !!clock && !clock.stale && clock.bpm != null },
  ]
})
</script>