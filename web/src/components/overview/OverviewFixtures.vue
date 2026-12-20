<template>
  <section v-if="cards.length" class="ov-lights" :aria-label="t('fixtures.title')">
    <div v-for="{ fixture, cells, colour } in cards" :key="fixture.index" class="ov-card">
      <header>
        <span class="ov-glow" :style="{ '--light': colour }" aria-hidden="true" />
        <h2>{{ fixture.name }}</h2>
        <span>{{ manyUniverses ? `U${fixture.universe} · ` : '' }}A{{ fixtureRange(fixture) }}</span>
      </header>
      <MonitorSlotGrid :cells="cells" :label="fixture.name" show-labels />
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import MonitorSlotGrid from '../monitor/MonitorSlotGrid.vue'
import { EMPTY_FRAME, assignedCells, fixtureRange, monitorFixtures, monitorFrames, sentColour } from '../monitor/monitorData'
import type { useShowStore } from '../../stores/show'
import '../monitor/studio-monitor.scss'

// The same live slots as Monitor: applied patch, values the helper sends.
const props = defineProps<{ show: ReturnType<typeof useShowStore> }>()
const { t } = useI18n()
const fixtures = computed(() => monitorFixtures(props.show.status))
const frames = computed(() => monitorFrames(props.show.status, props.show.connected))
const cards = computed(() => fixtures.value
  .map(fixture => ({ fixture, cells: assignedCells(fixture, frames.value.get(fixture.universe) ?? EMPTY_FRAME) }))
  .filter(card => card.cells.length)
  .map(card => ({ ...card, colour: sentColour(card.cells, card.fixture.profile) })))
const manyUniverses = computed(() => new Set(fixtures.value.map(f => f.universe)).size > 1)
</script>
