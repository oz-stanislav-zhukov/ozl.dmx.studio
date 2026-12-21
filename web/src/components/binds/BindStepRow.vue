<template>
  <li class="bind-step">
    <span v-tippy="{ content: copy.hints[step.kind], theme: 'ozl' }" class="bind-step__icon"><UIIcon :name="stepIcons[step.kind]" :size="13" /></span>
    <div class="bind-step__body">
      <UISelect v-if="'fixture' in step" v-model="fixture" :options="fixtureOptions" :aria-label="copy.steps.mode" />
      <UISelect v-if="'channel' in step" v-model="channel" :options="channelOptions" :aria-label="copy.steps.channel" />
      <UISelect v-if="step.kind === 'mode' || step.kind === 'channel'" v-model="value" :options="valueOptions" :aria-label="copy.hints[step.kind]" />
      <UISelect v-if="step.kind === 'look'" v-model="lightLook" :options="lookOptions" :aria-label="copy.steps.look" />
      <template v-if="step.kind === 'play'">
        <UISelect v-model="other" :options="bindOptions" :aria-label="copy.steps.play" />
        <UISelect v-model="part" :options="partOptions" :aria-label="copy.hints.play" />
      </template>
      <span v-if="step.kind === 'fader'" class="bind-step__pair">
        {{ copy.from }} <BindNumber :model-value="step.from" :max="255" :placeholder="copy.now" :label="copy.from" @update:model-value="v => put({ from: v })" />
        {{ copy.to }} <BindNumber :model-value="step.to" :max="255" :label="copy.to" @update:model-value="v => put({ to: v ?? 0 })" />
      </span>
      <button v-if="step.kind === 'preset'" type="button" class="bind-chip" :disabled="!view" @click="remember">
        <UIIcon name="camera" :size="12" />{{ copy.remember }} <small>{{ copy.remembered.replace('{n}', String(step.values.length)) }}</small>
      </button>
      <span v-if="'ms' in step" class="bind-step__pair">
        <template v-if="step.kind !== 'wait'">{{ copy.over }}</template>
        <BindNumber :model-value="step.ms" :max="MAX_MS" seconds :label="copy.steps.wait" @update:model-value="v => put({ ms: v ?? 0 })" /> {{ copy.sec }}
      </span>
      <button
        v-if="step.kind === 'fader'" v-tippy="{ content: copy.velocity, theme: 'ozl' }" type="button" class="bind-tool"
        :aria-pressed="step.velocity" :aria-label="copy.velocity" @click="put({ velocity: !step.velocity })"
      ><UIIcon name="soundwave" :size="13" /></button>
      <button
        v-if="'together' in step" v-tippy="{ content: copy.together, theme: 'ozl' }" type="button" class="bind-tool"
        :aria-pressed="step.together" :aria-label="copy.together" @click="put({ together: !step.together })"
      ><UIIcon name="layers" :size="13" /></button>
      <button
        v-tippy="{ content: copy.direct, theme: 'ozl' }" type="button" class="bind-tool"
        :aria-pressed="step.direct === true" :aria-label="copy.direct" @click="put({ direct: !step.direct })"
      ><UIIcon name="hand-index-thumb" :size="13" /></button>
    </div>
    <div class="bind-step__order">
      <button type="button" class="bind-tool" :disabled="first" :aria-label="copy.up" @click="emit('shift', -1)"><UIIcon name="arrow-up" :size="12" /></button>
      <button type="button" class="bind-tool" :disabled="last" :aria-label="copy.down" @click="emit('shift', 1)"><UIIcon name="arrow-down" :size="12" /></button>
      <button type="button" class="bind-tool" :aria-label="copy.drop" @click="emit('drop')"><UIIcon name="close" :size="12" /></button>
    </div>
  </li>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import UIIcon from '../../shared/ui/UIIcon.vue'
import UISelect from '../../shared/ui/UISelect.vue'
import BindNumber from './BindNumber.vue'
import { lookName, useBindStrings } from '../../i18n/binds'
import { useManualConsoleStrings } from '../../i18n/manualConsole'
import { fixturePlace, MAX_MS, type Bind, type BindItem } from '../../services/binds/model'
import { manualAudioSources } from '../../services/manualChannelAudio'
import { fixtureGroups, groupIdOf, groupPlace, placeProfile, stepPlaces } from '../../services/fixtureGroups'
import type { ManualBankView } from '../fixtures/manualStrips'
import { stepIcons, switchable, type FrameReader } from './bindSteps'

const props = defineProps<{
  step: BindItem; banks: ManualBankView[]; binds: readonly Bind[]; own: string; read: FrameReader; first: boolean; last: boolean
}>()
const emit = defineEmits<{ change: [step: BindItem]; shift: [by: number]; drop: [] }>()
const copy = useBindStrings()
const desk = useManualConsoleStrings()

type Patch = Partial<{
  fixture: string; channel: number; value: string; from: number | null; to: number; ms: number
  velocity: boolean; together: boolean; direct: boolean; values: number[]; look: string; bind: string; part: string
}>
const put = (patch: Patch) => emit('change', { ...props.step, ...patch } as BindItem)

const place = computed(() => 'fixture' in props.step ? props.step.fixture : '')
// A group shows the channels and looks of its first member.
const lead = (at: string) => groupIdOf(at) === null ? at : stepPlaces(at, true)[0] ?? ''
const view = computed(() => props.banks.find(b => fixturePlace(b.fixture) === lead(place.value)))
type Option = { value: string; label: string; disabled?: boolean }
const known = (options: Option[], value: string, missing: string): Option[] =>
  options.some(o => o.value === value) ? options : [{ value, label: missing, disabled: true }, ...options]

const fixtureOptions = computed(() =>
  known([
    ...props.banks.map(b => ({ value: fixturePlace(b.fixture), label: b.fixture.name })),
    ...fixtureGroups.value.map(g => ({ value: groupPlace(g.id), label: copy.value.group.replace('{name}', g.name || copy.value.groupUnnamed) })),
  ], place.value, copy.value.none))
const strips = computed(() => view.value ? props.step.kind === 'channel' ? switchable(view.value) : view.value.strips : [])
const channelOptions = computed(() => known(strips.value.map(s => ({ value: String(s.channel), label: s.name })), channel.value, copy.value.none))
const fixture = computed({
  get: () => place.value,
  set: next => {
    const bank = props.banks.find(b => fixturePlace(b.fixture) === lead(next))
    if (!bank || next === place.value) return
    // Same profile (a fixture to its group, one Spider to the other): keep
    // the chosen channel, value, look and preset as they are.
    if (placeProfile(lead(next)) === placeProfile(lead(place.value))) return put({ fixture: next })
    if (props.step.kind === 'preset') put({ fixture: next, values: props.read(bank) })
    else if (props.step.kind === 'channel') put({ fixture: next, channel: switchable(bank)[0]?.channel ?? 1, value: 'manual' })
    else if (props.step.kind === 'look') put({ fixture: next, look: bank.state?.looks?.[0] ?? '' })
    else if (props.step.kind === 'fader') put({ fixture: next, channel: 1 })
    else put({ fixture: next })
  },
})
const channel = computed({
  get: () => 'channel' in props.step ? String(props.step.channel) : '',
  set: next => put(props.step.kind === 'channel' ? { channel: Number(next), value: 'manual' } : { channel: Number(next) }),
})
const value = computed({ get: (): string => 'value' in props.step ? props.step.value : '', set: next => put({ value: next }) })
const valueOptions = computed<Option[]>(() => {
  const strip = props.step.kind === 'channel' ? view.value?.strips.find(s => s.channel === Number(channel.value)) : undefined
  if (strip?.field) {
    const own = (['manual', ...manualAudioSources] as const).map(id => ({ value: id as string, label: desk.value.sources[id] }))
    return view.value?.state?.channelsAuto?.includes(strip.channel)
      ? [{ value: 'auto', label: copy.value.auto }, ...own, { value: 'toggle', label: copy.value.toggle }] : own
  }
  return [{ value: 'auto', label: copy.value.auto }, { value: 'manual', label: copy.value.manual }, { value: 'toggle', label: copy.value.toggle }]
})
const lightLook = computed({ get: () => props.step.kind === 'look' ? props.step.look : '', set: next => put({ look: next }) })
const lookOptions = computed<Option[]>(() => {
  const profile = view.value?.fixture.profile ?? ''
  const options = (view.value?.state?.looks ?? []).map(id => ({ value: id, label: lookName(copy.value, profile, id) }))
  return known([...options, { value: '', label: copy.value.byMusic }], lightLook.value, copy.value.noLook)
})
const other = computed({ get: () => props.step.kind === 'play' ? props.step.bind : '', set: next => put({ bind: next }) })
const bindOptions = computed(() =>
  known(props.binds.filter(b => b.id !== props.own).map(b => ({ value: b.id, label: b.name })), other.value, copy.value.missingBind))
const part = computed({ get: (): string => props.step.kind === 'play' ? props.step.part : 'on', set: next => put({ part: next }) })
const partOptions = computed(() => [{ value: 'on', label: copy.value.partOn }, { value: 'off', label: copy.value.partOff }])
function remember() {
  if (view.value) put({ values: props.read(view.value) })
}
</script>
