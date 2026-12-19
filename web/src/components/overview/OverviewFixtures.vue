<template>
  <section v-if="cards.length" class="overview-fixtures" :aria-label="t('fixtures.title')">
    <div v-for="{ fixture, cells } in cards" :key="fixture.index" class="monitor-channels__group">
      <div class="monitor-channels__group-title">
        <strong>{{ fixture.name }}</strong>
        <span>{{ manyUniverses ? `U${fixture.universe} · ` : '' }}A{{ fixtureRange(fixture) }}</span>
      </div>
      <MonitorSlotGrid :cells="cells" :label="fixture.name" show-labels />
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import MonitorSlotGrid from '../monitor/MonitorSlotGrid.vue'
import { EMPTY_FRAME, assignedCells, fixtureRange, monitorFixtures, monitorFrames } from '../monitor/monitorData'
import { useShowStore } from '../../stores/show'
import '../monitor/studio-monitor.scss'
import './overview-fixtures.scss'

// The same live slots as Monitor: applied patch, values the helper sends.
const show = useShowStore()
const { t } = useI18n()
const fixtures = computed(() => monitorFixtures(show.status))
const frames = computed(() => monitorFrames(show.status, show.connected))
const cards = computed(() => fixtures.value
  .map(fixture => ({ fixture, cells: assignedCells(fixture, frames.value.get(fixture.universe) ?? EMPTY_FRAME) }))
  .filter(card => card.cells.length))
const manyUniverses = computed(() => new Set(fixtures.value.map(f => f.universe)).size > 1)
</script>
