<template>
  <dl class="monitor-readout" :aria-label="t('label')" :data-link="report.link">
    <div v-for="tile in tiles" :key="tile.id" class="monitor-readout__tile" :data-reading="tile.id" :data-tone="tile.tone">
      <span class="monitor-readout__icon"><UIIcon :name="tile.icon" :size="16" /></span>
      <div class="monitor-readout__text">
        <dt>{{ tile.label }}</dt>
        <dd>
          <strong>{{ tile.title }}</strong>
          <span v-if="tile.note">{{ tile.note }}</span>
        </dd>
      </div>
      <i v-if="tile.level !== undefined" class="monitor-readout__level" :style="{ '--level': tile.level }" aria-hidden="true" />
    </div>
  </dl>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import UIIcon from '../../shared/ui/UIIcon.vue'
import type { MonitorReadout } from './monitorReadout'
import { useMonitorReadoutI18n } from './monitorReadoutStrings'
import './MonitorReadout.scss'

const props = defineProps<{ report: MonitorReadout }>()
const { t, locale } = useMonitorReadoutI18n()
const transport = { artnet: 'Art-Net', sacn: 'sACN', ftdi: 'USB DMX', udmx: 'uDMX' }
const num = computed(() => new Intl.NumberFormat(locale.value, { maximumFractionDigits: 1 }))
const linkValue = computed(() => t(props.report.link === 'loading' ? 'loading' : 'unknown'))
const unitList = (items: readonly number[]) => {
  const shown = items.slice(0, 4).map(n => 'U' + n).join(', ')
  return items.length > 4 ? shown + ' +' + (items.length - 4) : shown
}

const audioTitle = computed(() => {
  const { input, link } = props.report
  if (link !== 'live') return linkValue.value
  if (input.state === 'off' || input.state === 'beatOnly') return t('input_' + input.state)
  return input.master ? t('master') : input.source || t('unknown')
})
const audioNote = computed(() => {
  const { input, link } = props.report
  if (link !== 'live' || ['off', 'beatOnly', 'live', 'loading', 'offline'].includes(input.state)) return ''
  if (input.state !== 'signal' && input.state !== 'samples') return t('input_' + input.state)
  return input.db === null ? t('input_' + input.state) : t('db', { value: Math.round(input.db) })
})
const audioTone = computed(() => {
  const state = props.report.input.state
  if (props.report.link !== 'live' || state === 'off' || state === 'beatOnly') return 'quiet'
  return state === 'signal' || state === 'samples' ? 'good' : 'watch'
})

const tempoTitle = computed(() => props.report.clock.bpm === null
  ? linkValue.value : t('bpm', { value: num.value.format(props.report.clock.bpm) }))
const tempoNote = computed(() => {
  const { clock, link } = props.report
  if (link !== 'live') return ''
  if (clock.kind === 'manual' || clock.kind === 'fallback') return t(clock.kind)
  if (clock.kind !== 'deck') return t('unknown')
  const origin = t(clock.origin ?? 'unknownDeck')
  const source = clock.deck === null ? origin : t('deck', { source: origin, deck: clock.deck })
  return clock.playing === false ? source + ' · ' + t('pause') : source
})
const tempoTone = computed(() => {
  const { clock, link } = props.report
  if (link !== 'live') return 'quiet'
  return clock.kind === 'fallback' || clock.playing === false || clock.bpm === null ? 'watch' : 'quiet'
})

const outputTitle = computed(() => {
  const { output } = props.report
  if (output.running === null) return linkValue.value
  return t(output.running ? 'on' : 'off')
})
const outputNote = computed(() => {
  const { output, link } = props.report
  if (link !== 'live') return ''
  if (output.error) return t('outputFault')
  if (output.configured === 0) return t('noOutput')
  if (output.running && output.frames.some(f => !f.complete)) return t('partial')
  return output.protocols.map(p => transport[p]).join(', ')
})
const outputTone = computed(() => {
  const { output } = props.report
  if (output.error) return 'error'
  if (output.configured === 0 || output.unserved.length) return 'watch'
  return output.running === true ? 'good' : 'quiet'
})

const phase = computed(() => props.report.show.stage ? t('state_' + props.report.show.stage) : '')
// Nothing to fix: the tile simply tells what the show is doing.
const calm = computed(() => props.report.reason === 'trigger' || (props.report.reason === 'unknown' && !!phase.value))
const causeTitle = computed(() => {
  const { reason, trigger, output } = props.report
  if (calm.value) return phase.value || (trigger ? t('trigger_' + trigger) : '')
  if (reason === 'outputError') return outputErrorText(output.error)
  return t('reason_' + reason, { universes: unitList(output.unserved) })
})
// The helper joins one error per route; say it once, in plain words.
function outputErrorText(raw: string | null | undefined) {
  const text = String(raw ?? '').toLowerCase()
  if (/input\/output|\beio\b/.test(text)) return t('err_io')
  if (/no such (file|device)|enoent|enodev/.test(text)) return t('err_missing')
  if (/busy|ebusy|in use/.test(text)) return t('err_busy')
  if (/permission|eacces|eperm/.test(text)) return t('err_denied')
  const parts = [...new Set(String(raw ?? '').split(';').map(s => s.trim()).filter(Boolean))]
  return parts.length === 1 && parts[0]!.length <= 60 ? parts[0]! : t('err_other')
}
const causeNote = computed(() => {
  const { reason, trigger, input } = props.report
  if (calm.value) return phase.value && trigger ? t('trigger_' + trigger) : ''
  return (reason === 'inputBusy' || reason === 'inputUnavailable') && input.error ? input.error : t('help_' + reason)
})
const causeTone = computed(() => {
  const { reason } = props.report
  if (reason === 'outputError') return 'error'
  if (reason === 'trigger' || reason === 'preview' || reason === 'unknown' || reason === 'loading') return 'quiet'
  return 'watch'
})
const causeIcon = computed(() => calm.value ? 'lightbulb' : causeTone.value === 'quiet' ? 'info-circle' : 'exclamation-circle')

// -72..0 dB, the same scale as the analyzer.
const level = computed(() => {
  const { input, link } = props.report
  return link !== 'live' || input.db === null ? undefined : Math.max(0, Math.min(1, 1 + input.db / 72))
})
const tiles = computed(() => [
  { id: 'audio', icon: 'soundwave', label: t('audio'), title: audioTitle.value, note: audioNote.value, tone: audioTone.value, level: level.value },
  { id: 'bpm', icon: 'speedometer2', label: t('tempo'), title: tempoTitle.value, note: tempoNote.value, tone: tempoTone.value },
  { id: 'output', icon: 'plug', label: t('output'), title: outputTitle.value, note: outputNote.value, tone: outputTone.value },
  { id: 'show', icon: causeIcon.value, label: t(calm.value ? 'show' : 'why'), title: causeTitle.value, note: causeNote.value, tone: causeTone.value },
])
</script>
