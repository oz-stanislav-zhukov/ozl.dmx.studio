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
          <button type="button" :aria-pressed="state.owner === 'music'" :disabled="busy || !allowed('release')" @click="run('release')">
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
          :disabled="!ready" @move="value => move(strip, value)" @source="choice => choose(strip, choice)"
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
import { allowedManualOp, manualTargetKey, useFixtureManualControl } from '../../services/manualControl'
import { rawFadersKey } from '../../services/rawFaders'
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

const state = computed(() => props.bank.state)
const key = computed(() => state.value ? manualTargetKey(state.value.target) : '')
const own = computed(() => state.value?.owner === 'manual-self')
const taken = computed(() => state.value?.owner === 'manual-other' || state.value?.owner === 'manual-unknown')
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
const shown = (strip: ManualStrip) => moved.get(strip.channel)?.value ?? props.frame.values[strip.address - 1] ?? 0
function move(strip: ManualStrip, value: number) {
  if (!ready.value || !state.value) return
  moved.set(strip.channel, { value, at: performance.now() })
  raw?.set(state.value.target, strip.channel, value)
}

const held = (strip: ManualStrip) => state.value?.channelsHeld?.includes(strip.channel) === true
function bound(strip: ManualStrip): ManualSourceChoice {
  return strip.field ? state.value?.audio?.[strip.field]?.source ?? 'manual' : 'manual'
}
function sourceOf(strip: ManualStrip): ManualSourceChoice {
  const wanted = strip.field && state.value ? sources?.pending.get(sources.slot(state.value.target, strip.field)) : undefined
  return wanted ?? (held(strip) ? 'manual' : bound(strip))
}
async function choose(strip: ManualStrip, choice: ManualSourceChoice) {
  const target = state.value?.target
  if (!target || !strip.field || !ready.value) return
  if (!own.value) await control?.run(target, 'takeover')
  if (!own.value) return
  moved.delete(strip.channel)
  if (choice !== bound(strip)) void sources?.choose(target, strip.field, choice)
  else if (choice !== 'manual') raw?.set(target, strip.channel, null) // the saved source again: let go of the fader
}
</script>
