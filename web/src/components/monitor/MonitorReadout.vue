<template>
  <section class="monitor-readout" :aria-label="t('label')" :data-link="report.link">
    <dl class="monitor-readout__grid">
      <div class="monitor-readout__cell" data-reading="audio" :data-tone="audioTone">
        <dt><UIIcon name="soundwave" :size="13" />{{ t('audio') }}</dt>
        <dd>
          <strong>{{ audioTitle }}</strong>
          <span v-if="audioNote">{{ audioNote }}</span>
        </dd>
      </div>
      <div class="monitor-readout__cell" data-reading="bpm" :data-tone="tempoTone">
        <dt><UIIcon name="speedometer2" :size="13" />{{ t('tempo') }}</dt>
        <dd>
          <strong>{{ tempoTitle }}</strong>
          <span v-if="tempoNote">{{ tempoNote }}</span>
        </dd>
      </div>
      <div class="monitor-readout__cell" data-reading="output" :data-tone="outputTone">
        <dt><UIIcon name="plug" :size="13" />{{ t('output') }}</dt>
        <dd>
          <strong>{{ outputTitle }}</strong>
          <span v-if="outputNote">{{ outputNote }}</span>
        </dd>
      </div>
      <div class="monitor-readout__cell monitor-readout__cause" :data-reason="report.reason" :data-tone="causeTone">
        <dt><UIIcon :name="causeIcon" :size="13" />{{ t(report.reason === 'trigger' ? 'lastDecision' : 'why') }}</dt>
        <dd>
          <strong>{{ causeTitle }}</strong>
          <span v-if="causeNote">{{ causeNote }}</span>
        </dd>
      </div>
    </dl>

    <details v-if="report.link === 'live'" class="monitor-readout__details">
      <summary class="studio-monitor__button">
        <UIIcon name="chevron-down" :size="11" />{{ t('details') }}
      </summary>
      <dl class="monitor-readout__facts">
        <div v-for="item in appliedFacts" :key="item.label">
          <dt>{{ item.label }}</dt>
          <dd>{{ item.value }}</dd>
        </div>
        <div v-if="helperError" class="monitor-readout__error">
          <dt>{{ t('helperError') }}</dt>
          <dd class="is-selectable">{{ helperError }}</dd>
        </div>
      </dl>
      <!--p class="monitor-readout__notice">{{ t('notDelivered') }}</p-->
    </details>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import UIIcon from '../../shared/ui/UIIcon.vue'
import type { MonitorReadout } from './monitorReadout'
import { useMonitorReadoutI18n } from './monitorReadoutStrings'
import './MonitorReadout.scss'

const props = defineProps<{ report: MonitorReadout }>()
const { t, locale } = useMonitorReadoutI18n()
const transport = { artnet: 'Art-Net', sacn: 'sACN', ftdi: 'USB DMX (FTDI)', udmx: 'uDMX' }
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
  return link !== 'live' || ['off', 'beatOnly', 'live', 'loading', 'offline'].includes(input.state)
    ? '' : t('input_' + input.state)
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
  if (output.running === true) return t('sending')
  if (output.running === false) return t(output.frames.length ? 'preview' : 'noPreview')
  return ''
})
const outputTone = computed(() => {
  const { output } = props.report
  if (output.error) return 'error'
  if (output.configured === 0 || output.unserved.length) return 'watch'
  return output.running === true ? 'good' : 'quiet'
})

const phase = computed(() => props.report.show.stage ? t('state_' + props.report.show.stage) : '')
const helperError = computed(() => props.report.output.error ||
  (props.report.reason === 'inputBusy' || props.report.reason === 'inputUnavailable' ? props.report.input.error : ''))
const causeTitle = computed(() => {
  const { reason, trigger, output } = props.report
  if (reason === 'trigger') return trigger ? t('trigger_' + trigger) : ''
  if (reason === 'outputError') return output.error
  return t('reason_' + reason, { universes: unitList(output.unserved) })
})
const causeNote = computed(() => props.report.reason === 'trigger' ? phase.value : t('help_' + props.report.reason))
const causeTone = computed(() => {
  const { reason } = props.report
  if (reason === 'outputError') return 'error'
  if (reason === 'trigger' || reason === 'preview' || reason === 'unknown' || reason === 'loading') return 'quiet'
  return 'watch'
})
const causeIcon = computed(() => props.report.reason === 'trigger' ? 'lightbulb' : causeTone.value === 'quiet' ? 'info-circle' : 'exclamation-circle')

const appliedFacts = computed(() => {
  const { input, output, mode } = props.report
  const facts: { label: string; value: string }[] = []
  if (mode) facts.push({ label: t('appliedMode'), value: t('mode_' + mode) })
  if (phase.value) facts.push({ label: t('step'), value: phase.value })
  if (props.report.trigger && props.report.reason !== 'trigger') {
    facts.push({ label: t('lastDecision'), value: t('trigger_' + props.report.trigger) })
  }
  if (input.db !== null) facts.push({ label: t('appliedLevel'), value: t('db', { value: num.value.format(input.db) }) })
  if (input.gate !== null) facts.push({ label: t('appliedGate'), value: t('db', { value: num.value.format(input.gate) }) })
  const protocols = output.protocols.map(p => transport[p]).join(', ')
  const routes = unitList(output.routes ?? [])
  if (routes || protocols) facts.push({ label: t('routes'), value: [routes, protocols].filter(Boolean).join(' · ') })
  if (output.frames.length) {
    const universes = unitList(output.frames.map(f => f.universe))
    facts.push({ label: t('frame'), value: [universes, t(output.frames.some(f => !f.complete) ? 'partial' : 'full')].join(' · ') })
  }
  return facts
})
</script>
