<template>
  <div class="panel studio-workspace manual-fixtures">
    <WorkspaceHeader icon="sliders" :title="copy.title" :subtitle="copy.description" />
    <p v-if="!previewVisible && (!connected || !snapshot || !status?.running)" class="manual-fixtures__notice" role="status">
      <UIIcon :name="!connected ? 'plug' : !snapshot ? 'info-circle' : 'stop-circle'" :size="15" />
      {{ !connected ? copy.offline : !snapshot ? copy.unsupported : copy.stopped }}
    </p>
    <p v-if="!fixtures.length" class="manual-fixtures__notice">{{ copy.none }}</p>

    <div v-else class="manual-fixtures__workspace">
      <nav
        class="manual-fixtures__list" :aria-label="copy.fixtures"
        @keydown="selectByKey"
      >
        <button
          v-for="device in fixtures" :key="device.selection"
          type="button" class="manual-fixtures__item"
          :aria-current="chosenKey === device.selection ? 'true' : undefined"
          :tabindex="chosenKey === device.selection ? 0 : -1"
          @click="selected = device.selection"
        >
          <code>U{{ device.universe }}/A{{ fixtureRange(device) }}</code>
          <span class="manual-fixtures__item-profile" :title="device.name">{{ device.name }}</span>
          <small v-if="connected && device.state && !previewVisible">
            {{ device.state.transitioning ? copy.transitioning : copy.owner[device.state.owner] }}
          </small>
        </button>
      </nav>

      <section v-if="fixture" class="manual-fixtures__editor" :aria-labelledby="headId">
        <header class="manual-fixtures__heading">
          <div>
            <code>U{{ fixture.universe }}/A{{ fixtureRange(fixture) }}</code>
            <h2 :id="headId">{{ fixture.name }}</h2>
          </div>
          <FixtureControlMode v-if="state && status?.running" :target="state.target" />
        </header>

        <StoppedDmxPreview v-if="previewVisible" :key="previewKey" :rows="previewRows" />
        <template v-else>
          <p class="manual-fixtures__info">
            <strong v-if="connected && status?.running">{{ copy.live }} · </strong>
            {{ connected && status?.running ? copy.output : copy.preview }}
          </p>
          <p v-if="state?.owner === 'music'" class="manual-fixtures__info">{{ copy.viewing }}</p>
          <p v-else-if="state?.owner === 'manual-other'" class="manual-fixtures__info">{{ copy.remoteHint }}</p>
          <p v-else-if="state?.owner === 'manual-unknown'" class="manual-fixtures__info">{{ copy.unknownHint }}</p>
          <p v-else-if="writeEnabled" class="manual-fixtures__info">{{ copy.handHint }}</p>

          <p v-if="state?.devicePosition?.active" class="manual-fixtures__info" data-testid="device-position-hint" role="status">
            {{ state.devicePosition.ready ? copy.deviceMotionActive : copy.deviceMotionWait }}
          </p>

          <p v-if="audioEnabled" class="manual-fixtures__info" data-testid="manual-audio-hint">{{ immediate ? copy.sourceLiveHint : copy.sourceHint }}</p>
          <p v-if="optics.pending" class="manual-fixtures__info" role="status">{{ opticsCopy.pending }}</p>
          <ManualDmxChannelBank
            v-if="baseRows.length" :key="targetKey" :target-key="targetKey" :rows="baseRows"
            :can-write="writeEnabled" :pending="pendingValue" :optics="optics.byAddress"
            :audio-enabled="audioEnabled" :audio-locked="busy || !connected || (immediate && !writeEnabled)"
            :immediate="immediate" :pending-sources="sourceState.pending" :errors="sourceState.errors" :sources="draftSources"
            @commit="commitValue" @source="chooseSource"
          />
          <p v-else class="manual-fixtures__notice"><UIIcon name="lock" :size="14" />{{ copy.layoutMissing }}</p>
          <p v-if="pendingValue || lastApplied === targetKey" class="manual-fixtures__info" role="status" data-testid="manual-byte-status">
            {{ pendingValue ? copy.sending : copy.sent }}
          </p>
        </template>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, inject, nextTick, ref, shallowReactive, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import StoppedDmxPreview from './StoppedDmxPreview.vue'
import { previewDmxRows } from './dmxPreview'
import UIIcon from '../../shared/ui/UIIcon.vue'
import WorkspaceHeader from '../overview/WorkspaceHeader.vue'
import FixtureControlMode from './FixtureControlMode.vue'
import ManualDmxChannelBank from './ManualDmxChannelBank.vue'
import { useManualStrings } from '../../i18n/manualFixtures'
import { useManualOpticsStrings } from '../../i18n/manualOptics'
import { allowedManualOp, manualTargetKey, useFixtureManualControl, type ManualTarget } from '../../services/manualControl'
import { scopedManualSourceKey } from '../../services/scopedManualSource'
import { canCommitManualSource, canConfigureManualAudio, draftManualAudioSource, manualAudioFields, type ManualAudioField, type ManualSourceChoice } from '../../services/manualChannelAudio'
import type { HelperStatus, ShowConfig } from '../../services/types'
import { EMPTY_FRAME, fixtureRange, monitorFrames } from '../monitor/monitorData'
import { manualDmxFixtures, manualDmxRows, type ManualDmxField } from './manualDmxView'
import { manualDmxOptics } from './manualDmxOptics'
import './ManualFixturesPanel.scss'

const props = withDefaults(defineProps<{
  status?: HelperStatus | null; connected?: boolean; draft?: ShowConfig | null; busy?: boolean
}>(), {
  status: null,
  connected: false,
  draft: null,
  busy: false,
})
const emit = defineEmits<{ source: [target: ManualTarget, field: ManualAudioField, source: ManualSourceChoice] }>()
const copy = useManualStrings()
const opticsCopy = useManualOpticsStrings()
const control = useFixtureManualControl()
const sourceCommit = inject(scopedManualSourceKey, null)
const headId = useId() + '-fixture'
const selected = ref('')
const snapshot = computed(() => control?.snapshot.value ?? null)
const fixtures = computed(() => manualDmxFixtures(props.status, control?.fixtures.value ?? []))
const fixture = computed(() => fixtures.value.find(item => item.selection === selected.value) ?? fixtures.value[0])
const chosenKey = computed(() => fixture.value?.selection ?? '')
const state = computed(() => fixture.value?.state)
const targetKey = computed(() => state.value ? manualTargetKey(state.value.target) : chosenKey.value)
const frame = computed(() => fixture.value
  ? monitorFrames(props.status, props.connected).get(fixture.value.universe) ?? EMPTY_FRAME
  : EMPTY_FRAME)
const baseRows = computed(() => fixture.value
  ? manualDmxRows(props.status, fixture.value, frame.value, snapshot.value?.isolatedLightBytes === true)
  : [])
const optics = computed(() => manualDmxOptics(props.status, props.connected, fixture.value, baseRows.value, props.draft))
const audioEnabled = computed(() => props.connected && !!props.draft && canConfigureManualAudio(props.status))
const immediate = computed(() => canCommitManualSource(props.status))
const sourceState = computed(() => {
  const pending: Partial<Record<ManualAudioField, ManualSourceChoice>> = {}
  const errors: Partial<Record<ManualAudioField, boolean>> = {}
  if (sourceCommit && state.value) {
    for (const field of manualAudioFields) {
      const id = sourceCommit.slot(state.value.target, field)
      const wanted = sourceCommit.pending.get(id)
      if (wanted !== undefined) pending[field] = wanted
      if (sourceCommit.errors.has(id)) errors[field] = true
    }
  }
  return { pending, errors }
})
const draftSources = computed(() => {
  const mapped: Partial<Record<ManualAudioField, ManualSourceChoice>> = {}
  if (audioEnabled.value && fixture.value) {
    for (const field of manualAudioFields) {
      mapped[field] = immediate.value ? state.value?.audio?.[field]?.source ?? 'manual'
        : draftManualAudioSource(props.draft, fixture.value, field)
    }
  }
  return mapped
})
const inflight = shallowReactive(new Map<string, { field: ManualDmxField; value: number }>())
const pendingValue = computed(() => inflight.get(targetKey.value))
const lastApplied = ref('')
const writeEnabled = computed(() => props.connected && props.status?.running === true && !!state.value && !pendingValue.value &&
  !control?.pending.get(targetKey.value) && allowedManualOp(snapshot.value, state.value, 'update'))
const { locale } = useI18n()
const previewRows = computed(() => fixture.value
  ? previewDmxRows(fixture.value.profile, baseRows.value, locale.value)
  : [])
const previewVisible = computed(() => props.connected && !props.busy && props.status?.running === false &&
  fixture.value?.safeMap === true && previewRows.value.length > 0)
const previewKey = computed(() => JSON.stringify([chosenKey.value, props.status?.patchRevision,
  previewRows.value.map(row => [row.address, row.label])]))

function selectByKey(event: KeyboardEvent) {
  const index = fixtures.value.findIndex(item => item.selection === chosenKey.value)
  if (index < 0) return
  let next = index
  if (event.key === 'Home') next = 0
  else if (event.key === 'End') next = fixtures.value.length - 1
  else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') next--
  else if (event.key === 'ArrowDown' || event.key === 'ArrowRight') next++
  else return
  event.preventDefault()
  const nav = event.currentTarget as HTMLElement
  const offset = Math.max(0, Math.min(next, fixtures.value.length - 1))
  selected.value = fixtures.value[offset]!.selection
  void nextTick(() => nav.querySelectorAll<HTMLButtonElement>('button')[offset]?.focus())
}

function chooseSource(key: string, field: ManualAudioField, source: ManualSourceChoice) {
  const target = state.value?.target
  if (audioEnabled.value && !props.busy && target && key === targetKey.value &&
      baseRows.value.some(row => row.field === field && row.range)) {
    if (immediate.value) {
      if (writeEnabled.value) void sourceCommit?.choose(target, field, source)
    } else if (source !== 'hit' && !field.startsWith('led')) {
      emit('source', target, field, source)
    }
  }
}

async function commitValue(key: string, field: ManualDmxField, value: number) {
  const target = state.value?.target
  const row = baseRows.value.find(item => item.field === field)
  const range = row?.range
  if (!control || !target || key !== targetKey.value || !writeEnabled.value || !range || row?.audio || row?.writeBlocked ||
      !Number.isInteger(value) || value < range.min || value > range.max || value === range.value) return
  const command = { field, value }
  inflight.set(key, command)
  if (lastApplied.value === key) lastApplied.value = ''
  try {
    if (await control.run(target, 'update', { [field]: value }) && targetKey.value === key) lastApplied.value = key
  } finally {
    if (inflight.get(key) === command) inflight.delete(key)
  }
}
</script>
