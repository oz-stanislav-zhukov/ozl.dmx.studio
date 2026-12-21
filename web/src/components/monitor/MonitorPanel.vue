<template>
  <div class="studio-monitor">
    <header class="ov-head">
      <h1>{{ t('title') }}</h1>
      <ul class="ov-head__states" role="status"><li :data-on="show.connected">{{ connectionLabel }}</li></ul>
    </header>

    <MonitorReadout :report="readout" />
    <p v-if="show.dirty" class="studio-monitor__draft studio-monitor__hint">
      <UIIcon name="pencil" :size="12" />{{ t('appliedOnly') }}
    </p>

    <MonitorStage
      :fixtures="stageFixtures" :coverage="coverage" :lights="lights" :selected="selected"
      :loading="show.loading" :historical="!show.connected && !!show.status"
      :edit-revision="editRevision" :availability="availability" :can-reset="canReset" :feedback="feedback"
      @select="selectFixture" @move="move" @reset="reset"
    />
    <MonitorChannels
      :frame="frame" :fixtures="universeFixtures" :universes="universes" :universe="universe"
      :selected="selected" :loading="show.loading" :connected="show.connected" :running="running"
      @select="selectFixture" @universe="requestedUniverse = $event"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import UIIcon from '../../shared/ui/UIIcon.vue'
import { useShowStore } from '../../stores/show'
import MonitorStage from './MonitorStage.vue'
import MonitorChannels from './MonitorChannels.vue'
import MonitorReadout from './MonitorReadout.vue'
import { monitorReadout } from './monitorReadout'
import { EMPTY_FRAME, assignedCells, bekLevels, rgbStrobeLevels, spiderMotion, fixtureCoverage, sentColour, spiderLevels, monitorFixtures, monitorFrames, monitorUniverses } from './monitorData'
import { useMonitorI18n } from './monitorStrings'
import { useMonitorPositionSave } from './useMonitorPositionSave'
import './studio-monitor.scss'

const props = defineProps<{ selected: number | null }>()
const emit = defineEmits<{ select: [index: number] }>()
const { t } = useMonitorI18n()
const show = useShowStore()

const fixtures = computed(() => monitorFixtures(show.status))
const { stageFixtures, editRevision, availability, feedback, canReset, move, reset } = useMonitorPositionSave(show, fixtures)
const universes = computed(() => monitorUniverses(show.status, fixtures.value))
const frames = computed(() => monitorFrames(show.status, show.connected))
const requestedUniverse = ref<number | null>(null)
const universe = computed(() => {
  const preferred = requestedUniverse.value ?? fixtures.value.find(f => f.index === props.selected)?.universe
  return preferred && universes.value.includes(preferred) ? preferred : universes.value[0] ?? null
})
const frame = computed(() => universe.value === null ? EMPTY_FRAME : frames.value.get(universe.value) ?? EMPTY_FRAME)
const universeFixtures = computed(() => fixtures.value.filter(item => item.universe === universe.value))
const coverage = computed(() => new Map(fixtures.value.map(f => [f.index, fixtureCoverage(f, frames.value.get(f.universe) ?? EMPTY_FRAME)])))

const lights = computed(() => new Map(fixtures.value.map(f => {
  const cells = assignedCells(f, frames.value.get(f.universe) ?? EMPTY_FRAME)
  return [f.index, { colour: sentColour(cells, f.profile), spider: spiderLevels(f.profile, cells), legs: spiderMotion(f.profile, cells), bek: bekLevels(f.profile, cells), strobe: rgbStrobeLevels(f.profile, cells) }]
})))
const running = computed(() => show.connected && show.status?.running === true)
const expired = computed(() => show.statusElapsedMs > 1500)
const readout = computed(() => monitorReadout(show.status, show.audioView, show.connected, show.loading, expired.value))
const connectionLabel = computed(() => t(show.loading ? 'loading' : show.connected ? 'online' : readout.value.link === 'stale' ? 'stale' : 'offline'))

function selectFixture(index: number) {
  const fixture = fixtures.value.find(f => f.index === index)
  if (!fixture) return
  requestedUniverse.value = fixture.universe
  emit('select', index)
}
</script>
