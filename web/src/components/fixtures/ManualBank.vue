<template>
  <section class="manual-bank" :data-mode="own ? 'manual' : 'auto'" :aria-label="bank.fixture.name">
    <header class="manual-bank__head">
      <h2>{{ bank.fixture.name }}</h2>
      <span class="manual-bank__range">{{ fixtureRange(bank.fixture) }}</span>
      <span v-if="problem" class="manual-bank__problem" role="status">{{ problem }}</span>
      <button
        v-if="lit" v-tippy="{ content: bindCopy.dropLook, theme: 'ozl' }" type="button" class="manual-bank__look" :aria-label="lookLabel + '. ' + bindCopy.dropLook"
        @click="dropLook"
      ><UIIcon name="stars" :size="12" />{{ lookLabel }}<UIIcon name="close" :size="10" /></button>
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
          :returns="!!midi && midi.returns(slotOf(strip))" @returns="on => midi?.setReturn(slotOf(strip), on)"
        />
      </div>
    </div>
    <SyncCover v-if="leader" :leader="leader" />
  </section>
</template>

<script setup lang="ts">
import { computed, inject, reactive, watch } from 'vue'
import UIIcon from '../../shared/ui/UIIcon.vue'
import ManualFader from './ManualFader.vue'
import SyncCover from './SyncCover.vue'
import { useShowStore } from '../../stores/show'
import { syncLeader } from '../../services/fixtureSync'
import { useManualConsoleStrings } from '../../i18n/manualConsole'
import { lookName, useBindStrings } from '../../i18n/binds'
import { useManualStrings } from '../../i18n/manualFixtures'
import { allowedManualOp, manualTaken, manualTargetKey, useFixtureManualControl } from '../../services/manualControl'
import { heldLooksKey } from '../../services/heldLooks'
import { manualEntryKey } from '../../services/manualEntry'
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
const looks = inject(heldLooksKey, null)
const entry = inject(manualEntryKey, null)
const bindCopy = useBindStrings()

const state = computed(() => props.bank.state)
const key = computed(() => state.value ? manualTargetKey(state.value.target) : '')
const own = computed(() => state.value?.owner === 'manual-self')
// A follower repeats another fixture byte for byte: its faders do nothing.
const applied = useShowStore()
const leader = computed(() => syncLeader(applied.status?.config.patch, applied.status?.config.patch?.[props.bank.fixture.index]))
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
const lit = computed(() => props.connected && props.running ? state.value?.look ?? '' : '')
const lookLabel = computed(() => lookName(bindCopy.value, props.bank.fixture.profile, lit.value))
function dropLook() {
  if (state.value) void looks?.set(state.value.target, null)
}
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
  if (own.value && autoOf(strip)) keep(strip.channel, false)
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
  if (!state.value?.channelsAuto?.includes(strip.channel)) return undefined
  return !own.value || (wished.get(strip.channel)?.on ?? follows(strip.channel))
}
// The set of channels left to the show comes back with the next Manual.
function keep(channel: number, on: boolean) {
  if (!state.value) return
  const set = new Set(state.value.channelsFollow ?? [])
  for (const [other, wish] of wished) wish.on ? set.add(other) : set.delete(other)
  on ? set.add(channel) : set.delete(channel)
  entry?.remember(state.value.target, [...set])
}
function setAuto(strip: ManualStrip, on: boolean) {
  if (!own.value || !ready.value || !state.value) return
  keep(strip.channel, on)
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
  if (autoOf(strip)) setAuto(strip, false)
  if (choice !== bound(strip)) void sources?.choose(target, strip.field, choice)
  else if (choice !== 'manual') raw?.set(target, strip.channel, null) // the saved source again: let go of the fader
}
</script>
