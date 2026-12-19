<template>
  <section class="manual-bank" :data-mode="own ? 'manual' : 'auto'" :aria-label="bank.fixture.name">
    <header class="manual-bank__head">
      <h2>{{ bank.fixture.name }}</h2>
      <span class="manual-bank__range">{{ fixtureRange(bank.fixture) }}</span>
      <span v-if="problem" class="manual-bank__problem" role="status">{{ problem }}</span>
      <template v-if="state">
        <button
          v-if="state.autoHead" v-tippy="{ content: copy.axes, theme: 'ozl' }" type="button" class="manual-bank__icon"
          :aria-pressed="state.autoHead.enabled" :disabled="!allowed('auto')" :aria-label="copy.axes" @click="run('auto')"
        ><UIIcon name="arrows-move" :size="14" /></button>
        <div class="manual-bank__mode" role="group" :aria-busy="busy">
          <button type="button" :aria-pressed="state.owner === 'music'" :disabled="busy || !canAuto" @click="toAuto">
            <UIIcon name="music" :size="13" />{{ copy.auto }}
          </button>
          <button type="button" :aria-pressed="state.owner !== 'music'" :disabled="busy || !allowed('takeover')" @click="run('takeover')">
            <UIIcon name="sliders" :size="13" />{{ copy.manual }}
          </button>
        </div>
      </template>
    </header>
    <div class="manual-bank__strips">
      <div v-for="group in groups" :key="group[0]!.address" class="manual-bank__group" :style="{ flexGrow: group.length }">
        <ManualFader
          v-for="strip in group" :key="strip.address" :strip="strip" :value="shown(strip)" :source="sourceOf(strip)"
          :disabled="!ready" :locked="!ready || !own || busy" :auto="autoOf(strip)" :keys="!!midi && (midi.ready.value || noteOf(strip) !== undefined)"
          :note="noteOf(strip)" :waiting="!!midi && midi.learning.value === slotOf(strip)"
          @move="value => move(strip, value)" @source="choice => choose(strip, choice)" @auto="on => setAuto(strip, on)"
          @learn="midi?.learn(slotOf(strip))" @unbind="midi?.unbind(slotOf(strip))"
        />
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, inject, reactive, watch } from 'vue'
import UIIcon from '../../shared/ui/UIIcon.vue'
import ManualFader from './ManualFader.vue'
import { useManualConsoleStrings } from '../../i18n/manualConsole'
import { useManualStrings } from '../../i18n/manualFixtures'
import { allowedManualOp, manualTaken, manualTargetKey, useFixtureManualControl } from '../../services/manualControl'
import { rawFadersKey } from '../../services/rawFaders'
import { midiKeysKey } from '../../services/midiKeys'
import { scopedManualSourceKey } from '../../services/scopedManualSource'
import type { ManualSourceChoice } from '../../services/manualChannelAudio'
import { fixtureRange, type MonitorFrame } from '../monitor/monitorData'
import type { ManualBankView, ManualStrip } from './manualStrips'

const props = defineProps<{ bank: ManualBankView; frame: MonitorFrame; connected: boolean; running: boolean }>()
const copy = useManualConsoleStrings()
const manualCopy = useManualStrings()
const control = useFixtureManualControl()
const raw = inject(rawFadersKey, null)
const sources = inject(scopedManualSourceKey, null)
const midi = inject(midiKeysKey, null)

const state = computed(() => props.bank.state)
const key = computed(() => state.value ? manualTargetKey(state.value.target) : '')
const own = computed(() => state.value?.owner === 'manual-self')
const taken = computed(() => !!state.value && manualTaken(state.value) && !state.value.forceable)
const busy = computed(() => !!control?.pending.get(key.value))
const ready = computed(() => props.connected && props.running && !!raw && !!state.value?.channelCaps && !taken.value)
const problem = computed(() => {
  if (!props.connected) return copy.value.offline
  if (!state.value?.channelCaps) return copy.value.update
  if (!props.running) return copy.value.stopped
  if (taken.value) return copy.value.other
  const error = control?.errors.get(key.value)
  return error ? manualCopy.value.errors[error] : ''
})
const groups = computed(() => {
  const out = new Map<number, ManualStrip[]>()
  for (const strip of props.bank.strips) out.set(strip.group, [...(out.get(strip.group) ?? []), strip])
  return [...out.values()]
})

function allowed(op: 'takeover' | 'release' | 'auto') {
  return !!state.value && allowedManualOp(control?.snapshot.value ?? null, state.value, op)
}
function run(op: 'takeover' | 'release' | 'auto') {
  if (state.value && allowed(op)) void control?.run(state.value.target, op)
}

// A fixture whose lease got lost is taken back first, then handed to the show.
const canAuto = computed(() => allowed('release') || !!state.value && manualTaken(state.value) && allowed('takeover'))
async function toAuto() {
  const target = state.value?.target
  if (!target || !canAuto.value) return
  if (!allowed('release') && !await control?.run(target, 'takeover')) return
  await control?.run(target, 'release')
}

// A moved fader stays under the hand until the frame confirms it.
const moved = reactive(new Map<number, { value: number; at: number }>())
const HOLD_MS = 2500
watch(() => props.frame, frame => {
  for (const [channel, hand] of moved) {
    const age = performance.now() - hand.at
    const actual = frame.values[props.bank.fixture.address + channel - 2]
    if (age > HOLD_MS || (age > 300 && actual === hand.value)) moved.delete(channel)
  }
})
const slotOf = (strip: ManualStrip) => midi?.id(props.bank.fixture, strip.channel) ?? ''
const noteOf = (strip: ManualStrip) => midi?.note(slotOf(strip))
const shown = (strip: ManualStrip) => midi?.pressed.get(slotOf(strip)) ?? moved.get(strip.channel)?.value ?? props.frame.values[strip.address - 1] ?? 0
function move(strip: ManualStrip, value: number) {
  if (!ready.value || !state.value) return
  moved.set(strip.channel, { value, at: performance.now() })
  wished.delete(strip.channel)
  midi?.forget(slotOf(strip))
  raw?.set(state.value.target, strip.channel, value)
}

// What was just asked for, until the helper reports it.
const wished = reactive(new Map<number, { on: boolean; at: number }>())
const follows = (channel: number) => state.value?.channelsFollow?.includes(channel) === true
watch(() => props.frame, () => {
  for (const [channel, wish] of wished) {
    if (follows(channel) === wish.on || performance.now() - wish.at > HOLD_MS) wished.delete(channel)
  }
})
function autoOf(strip: ManualStrip): boolean | undefined {
  if (strip.field || !state.value?.channelsAuto?.includes(strip.channel)) return undefined
  return !own.value || (wished.get(strip.channel)?.on ?? follows(strip.channel))
}
function setAuto(strip: ManualStrip, on: boolean) {
  if (!own.value || !ready.value || !state.value) return
  wished.set(strip.channel, { on, at: performance.now() })
  moved.delete(strip.channel)
  midi?.forget(slotOf(strip))
  raw?.set(state.value.target, strip.channel, on ? 'auto' : null)
}

const held = (strip: ManualStrip) => state.value?.channelsHeld?.includes(strip.channel) === true
function bound(strip: ManualStrip): ManualSourceChoice {
  return strip.field ? state.value?.audio?.[strip.field]?.source ?? 'manual' : 'manual'
}
function sourceOf(strip: ManualStrip): ManualSourceChoice {
  const wanted = strip.field && state.value ? sources?.pending.get(sources.slot(state.value.target, strip.field)) : undefined
  return wanted ?? (held(strip) ? 'manual' : bound(strip))
}
function choose(strip: ManualStrip, choice: ManualSourceChoice) {
  const target = state.value?.target
  if (!target || !strip.field || !ready.value || !own.value) return
  midi?.forget(slotOf(strip))
  moved.delete(strip.channel)
  if (choice !== bound(strip)) void sources?.choose(target, strip.field, choice)
  else if (choice !== 'manual') raw?.set(target, strip.channel, null) // the saved source again: let go of the fader
}
</script>
