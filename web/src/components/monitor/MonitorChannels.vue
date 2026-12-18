<template>
  <section class="section monitor-channels" aria-labelledby="monitor-channels-title">
    <div class="section__header monitor-channels__head">
      <h2 id="monitor-channels-title"><UIIcon name="grid-3x3-gap" :size="15" />{{ t('channels') }}</h2>
      <div class="monitor-channels__summary" v-if="universe !== null">
        <span class="studio-monitor__badge">{{ t('assigned', { n: assigned }) }}</span>
        <span v-if="frame.received" class="studio-monitor__badge" data-testid="monitor-frame-count">
          {{ t('measured', { n: frame.received }) }}
        </span>
      </div>
    </div>
    <div class="monitor-channels__body" :aria-busy="loading || undefined">
      <div v-if="loading" class="monitor-channels__loading" aria-hidden="true">
        <span v-for="n in 9" :key="n" class="studio-monitor__skeleton" />
      </div>
      <p v-else-if="universe === null" class="studio-monitor__empty">
        <UIIcon name="grid-3x3-gap" :size="16" />{{ connected ? t('noUniverse') : t('offlineFrame') }}
      </p>
      <template v-else>
        <div class="monitor-channels__controls">
          <div class="monitor-channels__field">
            <label for="monitor-universe-select">{{ t('universe') }}</label>
            <UISelect
              id="monitor-universe-select"
              data-testid="monitor-universe"
              aria-haspopup="listbox"
              :model-value="String(universe)"
              :options="universeOptions"
              @update:model-value="switchUniverse"
            />
          </div>
          <div class="monitor-channels__modes" role="group" :aria-label="t('mode')">
            <button
              type="button" class="studio-monitor__button" data-testid="monitor-mode-patched"
              :aria-pressed="mode === 'patched'" @click="mode = 'patched'"
            >{{ t('patched') }}</button>
            <button
              type="button" class="studio-monitor__button" data-testid="monitor-mode-full"
              :aria-pressed="mode === 'full'" @click="mode = 'full'"
            >{{ t('full') }}</button>
          </div>
          <!--ul class="monitor-channels__legend" :aria-label="t('channels')">
            <li><b>0</b>{{ t('zero') }}</li>
            <li><b class="monitor-channels__legend-value">1–255</b>{{ t('nonzero') }}</li>
            <li><b class="monitor-channels__legend-missing">{{ t('noValue') }}</b>{{ t('missing') }}</li>
          </ul-->
        </div>
        <!--p class="monitor-channels__note" data-testid="monitor-frame-note">
          <UIIcon name="info-circle" :size="13" />
          <span>{{ sourceNote }}<span v-if="frame.received > 0 && frame.received < DMX_SIZE"> {{ t('partialFrame') }}</span></span>
        </p-->

        <div v-if="mode === 'patched' && groups.length" class="monitor-channels__groups">
          <div v-for="group in groups" :key="group.fixture.index" class="monitor-channels__group">
            <button
              type="button" class="monitor-channels__group-title studio-monitor__button"
              :aria-pressed="group.fixture.index === selected" @click="emit('select', group.fixture.index)"
            >
              <strong>{{ group.fixture.name }}</strong>
              <span>A{{ fixtureRange(group.fixture) }}</span>
            </button>
            <MonitorSlotGrid v-if="group.cells.length" :cells="group.cells" :label="group.fixture.name" show-labels />
            <p v-else class="monitor-channels__no-map">{{ t('unnamedMap') }}</p>
          </div>
        </div>
        <p v-else-if="mode === 'patched'" class="studio-monitor__empty">
          <UIIcon name="diagram-3" :size="16" />{{ t('noPatch') }}
        </p>
        <MonitorSlotGrid v-else :cells="fullCells" :label="t('full')" />
      </template>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import UIIcon from '../../shared/ui/UIIcon.vue'
import UISelect from '../../shared/ui/UISelect.vue'
import MonitorSlotGrid from './MonitorSlotGrid.vue'
import { useMonitorI18n } from './monitorStrings'
import { assignedCells, DMX_SIZE, fixtureRange, universeCells, type MonitorFixture, type MonitorFrame } from './monitorData'

const props = defineProps<{
  frame: MonitorFrame
  fixtures: readonly MonitorFixture[]
  universes: readonly number[]
  universe: number | null
  selected: number | null
  loading: boolean
  connected: boolean
  running: boolean
}>()
const emit = defineEmits<{ universe: [id: number]; select: [index: number] }>()
const { t } = useMonitorI18n()

const mode = ref<'patched' | 'full'>('patched')
const universeOptions = computed(() => props.universes.map(id => ({ value: String(id), label: String(id) })))
const groups = computed(() => props.fixtures.map(fixture => ({ fixture, cells: assignedCells(fixture, props.frame) })))
const assigned = computed(() => props.fixtures.reduce((count, f) => count + (f.end === null ? 0 : f.end - f.address + 1), 0))
const fullCells = computed(() => universeCells(props.fixtures, props.frame))
const sourceNote = computed(() => {
  if (!props.connected) return t('offlineFrame')
  if (!props.frame.received) return t('noFrame')
  return t(props.running ? 'helperFrame' : 'previewFrame')
})

function switchUniverse(value: string) {
  const id = props.universes.find(candidate => String(candidate) === value)
  if (id !== undefined) emit('universe', id)
}
</script>
