<template>
  <section class="audio-flow" :aria-labelledby="headingId">
    <header class="audio-flow__heading">
      <h2 class="sr-only" :id="headingId">{{ t('flowTitle') }}</h2>
      <span v-if="pending || report.link === 'live'" :data-pending="pending">
        <UIIcon v-if="pending" name="pencil" :size="12" />
        {{ t(pending ? 'pending' : 'applied') }}
      </span>
    </header>
    <ol class="audio-flow__steps">
      <li v-for="(card, index) in cards" :key="card.id" :data-step="card.id" :data-state="card.state" :data-tone="card.tone">
        <h3>
          <span class="audio-flow__number" aria-hidden="true">{{ index + 1 }}</span>
          <span>{{ card.name }}</span>
          <UIIcon :name="card.icon" :size="14" />
        </h3>
        <p class="audio-flow__status" :class="{ 'audio-flow__status--tempo': card.id === 'rhythm' && report.clock.bpm !== null }">
          {{ card.summary }}
        </p>
        <ul v-if="card.lines.length" class="audio-flow__lines">
          <li v-for="line in card.lines" :key="line.text" :data-kind="line.kind">{{ line.text }}</li>
        </ul>
        <dl v-if="card.id === 'input' && inputMetrics.length" class="audio-flow__input-metrics">
          <div v-for="measure in inputMetrics" :key="measure.id" :data-metric="measure.id">
            <dt :class="{ 'sr-only': measure.id === 'level' }">{{ measure.label }}</dt>
            <dd v-if="measure.value !== null">{{ t('dBFS', { value: number(measure.value, 1) }) }}</dd>
            <dd v-else>
              <span aria-hidden="true">—</span>
              <span class="sr-only">{{ t('metricUnavailable') }}</span>
            </dd>
          </div>
        </dl>
        <details v-if="card.error" class="audio-flow__details">
          <summary>{{ t('details') }}</summary>
          <p class="is-selectable">{{ card.error }}</p>
        </details>
      </li>
    </ol>
    <details class="audio-flow__details audio-flow__frame-help">
      <summary>
        <UIIcon name="info-circle" :size="13" />
        {{ t('frameHelp') }}
        <UIIcon class="audio-flow__frame-chevron" name="chevron-right" :size="10" />
      </summary>
      <p>{{ t('deliveryNote') }}</p>
      <p>{{ t('frameInMonitor') }}</p>
    </details>
  </section>
</template>

<script setup lang="ts">
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import UIIcon from '../../shared/ui/UIIcon.vue'
import { useAudioFlowI18n } from './audioFlowStrings'
import type { AudioFlowReport } from './audioFlow'
import './AudioSignalFlow.scss'

const props = defineProps<{ report: AudioFlowReport; pending: boolean }>()
const headingId = `audio-flow-heading-${useId()}`
const { t, locale } = useAudioFlowI18n()
const { t: common } = useI18n({ useScope: 'global' })

const stepNames = [
  { id: 'input', icon: 'soundwave' },
  { id: 'rhythm', icon: 'metronome' },
  { id: 'decision', icon: 'lightbulb' },
  { id: 'transport', icon: 'plug' },
] as const

const tone = (value: boolean, fail: 'quiet' | 'warning' = 'quiet') => value ? 'good' : fail
const units = (items: number[]) => {
  const shown = items.slice(0, 4).map(n => `U${n}`).join(', ')
  return items.length > 4 ? `${shown} ${t('many', { count: items.length - 4 })}` : shown
}
const number = (value: number, digits: number) =>
  new Intl.NumberFormat(locale.value, { maximumFractionDigits: digits }).format(value)
const routeNames = { artnet: 'Art-Net', sacn: 'sACN', ftdi: 'USB DMX (FTDI)', udmx: 'uDMX' }
const inputMetrics = computed(() => {
  const { link, input } = props.report
  if (link !== 'live' || input.state === 'off' || input.state === 'beatOnly') return []
  return [
    { id: 'level', label: t('inputLevel'), value: input.db },
    { id: 'threshold', label: t('gateLabel'), value: input.gate },
  ]
})

type Detail = { text: string; kind: 'context' | 'metric' | 'note' }
const context = (text: string): Detail => ({ text, kind: 'context' })
const metric = (text: string): Detail => ({ text, kind: 'metric' })
const note = (text: string): Detail => ({ text, kind: 'note' })

const cards = computed(() => {
  const { link, input, clock, output, mode, show } = props.report
  const slots = stepNames.map(step => ({ ...step, name: t(step.id) }))
  if (link !== 'live') return slots.map(step => ({
    ...step, state: link, tone: 'quiet', summary: t(link), lines: [] as Detail[], error: '',
  }))

  const inputLines: Detail[] = []
  if (input.state === 'off') inputLines.push(note(t('offNote')))
  else if (input.state === 'beatOnly') inputLines.push(note(t('beatOnlyNote')))
  else if (input.master) inputLines.push(context(t('master')))
  else if (input.source) inputLines.push(context(t('inputSource', { source: input.source })))
  else inputLines.push(context(t('sourceUnavailable')))

  const rhythmLines: Detail[] = []
  if (clock.kind === 'deck') {
    const origin = clock.origin ? t(`origin_${clock.origin}`) : t('originUnknown')
    rhythmLines.push(context(clock.deck === null ? origin : t('originWithDeck', { source: origin, deck: clock.deck })))
    if (clock.beat !== null) rhythmLines.push(metric(t('beat', { beat: clock.beat })))
    if (clock.playing === false) rhythmLines.push(note(t('paused')))
  } else {
    rhythmLines.push(context(t(clock.kind === 'reference' ? 'clockReference' : clock.kind === 'fallback' ? 'clockFallback' : clock.kind === 'manual' ? 'clockManual' : 'clockUnreported')))
  }
  if (input.hit !== null) rhythmLines.push(note(t('hit', { value: number(input.hit * 100, 0) })))

  const showLines: Detail[] = []
  if (mode) {
    const modeKey = { off: 'modeOff', beat: 'modeBeat', audio: 'modeAudio', hybrid: 'modeHybrid' }[mode]
    showLines.push(metric(t('mode', { value: common(`audio.${modeKey}`) })))
  }
  if (show.program && show.stage !== 'manual') {
    showLines.push(metric(t('program', { value: common(show.program === 'music' ? 'showProgram.programMusic' : 'showProgram.programPhrases') })))
  }
  if (show.stage === 'phrases' && show.phraseBeats !== null) showLines.push(metric(t('phrase', { beats: show.phraseBeats })))

  const outputState = output.running === null ? 'unknownOutput' : output.running ? 'sending' : 'stopped'
  const transportLines: Detail[] = []
  if (output.error) transportLines.push(note(t(outputState)))
  if (output.configured && output.configured > 0) {
    const routeKinds = output.protocols.map(p => routeNames[p])
    if (output.unknownTransport || !routeKinds.length) routeKinds.push(t('unknownTransport'))
    const routes = [routeKinds.join(', '), units(output.routes ?? [])].filter(Boolean).join(' · ')
    transportLines.push(context(t('routes', { routes })))
  }
  if (output.unserved.length && output.configured && output.configured > 0) {
    transportLines.push(note(t('noUniverseRoute', { universes: units(output.unserved) })))
  }
  if (output.frames.length) {
    const universes = units(output.frames.map(f => f.universe))
    transportLines.push(metric(t(output.running === false ? 'framePreview' : 'frameSample', { universes })))
    if (output.frames.some(f => !f.complete)) transportLines.push(note(t('partialFrame')))
  } else transportLines.push(note(t('noFrame')))

  return [
    { ...slots[0]!, state: input.state, tone: tone(input.state === 'signal' || input.state === 'samples',
      input.state === 'off' || input.state === 'beatOnly' ? 'quiet' : 'warning'),
      summary: t(input.state === 'live' || input.state === 'offline' || input.state === 'loading'
        ? 'input_unavailable' : `input_${input.state}`), lines: inputLines, error: input.error },
    { ...slots[1]!, state: clock.kind, tone: tone(clock.kind === 'deck' && clock.bpm !== null),
      summary: clock.bpm === null ? t('noClock') : t('bpm', { value: number(clock.bpm, 2) }), lines: rhythmLines, error: '' },
    { ...slots[2]!, state: show.stage ?? 'unknown', tone: 'quiet',
      summary: show.stage ? t(`stage_${show.stage}`) : t('noDecision'), lines: showLines, error: '' },
    { ...slots[3]!, state: outputState, tone: output.error ? 'error' : output.unserved.length ? 'warning' : tone(output.running === true),
      summary: t(output.error ? 'outputFault' : output.configured === 0 && output.running === false ? 'noRoute' : outputState),
      lines: transportLines, error: output.error },
  ]
})
</script>
