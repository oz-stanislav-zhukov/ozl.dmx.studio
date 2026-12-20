<template>
  <div class="studio-monitor__top">
    <section class="ov-card monitor-stage" aria-labelledby="monitor-stage-title">
      <div class="section__header">
        <h2 id="monitor-stage-title">{{ t('stage') }}</h2>
        <span id="monitor-layout-hint" class="studio-monitor__hint monitor-stage__layout-hint">
          <UIIcon v-if="editRevision" name="arrows-move" :size="13" />{{ t(availability) }}
        </span>
      </div>
      <div class="monitor-stage__surface" :aria-busy="loading || undefined">
        <div v-if="loading" class="monitor-stage__loading" aria-hidden="true">
          <span class="studio-monitor__skeleton" />
          <span class="studio-monitor__skeleton" />
        </div>
        <div v-else-if="pins.length" class="monitor-stage__plot" @lostpointercapture="lostCapture">
          <button
            v-for="pin in pins" :key="pin.key" type="button"
            class="monitor-stage__pin studio-monitor__button"
            :class="{ 'monitor-stage__pin--edge': pin.y > 0.74, 'monitor-stage__pin--spider': lights.get(pin.fixture.index)?.spider }"
            :style="{ left: pin.x * 100 + '%', top: pin.y * 100 + '%', '--light': lights.get(pin.fixture.index)?.colour }"
            v-tippy="{ content: pin.description, theme: 'ozl', placement: 'top' }"
            :aria-label="pin.description"
            :aria-pressed="pin.selected"
            :aria-describedby="editRevision ? 'monitor-layout-hint monitor-layout-note' : undefined"
            :data-coverage="coverage.get(pin.fixture.index)?.state"
            :data-layout-editable="!!editRevision"
            :data-layout-origin="pin.fixtures.length === 1 && preview?.fixture.index === pin.fixture.index"
            :data-layout-address="pin.fixture.address"
            @pointerdown="begin($event, pin.fixture)"
            @click="click($event, pin.next, pin.fixture)"
            @keydown="key($event, pin.fixture)"
          >
            <StageSpider v-if="lights.get(pin.fixture.index)?.spider" :levels="lights.get(pin.fixture.index)!.spider!" :address="formatAddress(pin.fixture.address)" />
            <span v-else class="monitor-stage__mark" aria-hidden="true">
              <span class="studio-monitor__dot" />
              <span>{{ formatAddress(pin.fixture.address) }}</span>
              <span v-if="pin.fixtures.length > 1" class="monitor-stage__copies">×{{ pin.fixtures.length }}</span>
            </span>
            <span v-if="!pin.dense || pin.selected" class="monitor-stage__name" aria-hidden="true">{{ pin.fixture.name }}</span>
          </button>
          <div v-if="preview" class="monitor-stage__pin monitor-stage__preview studio-monitor__button"
            :class="{ 'monitor-stage__pin--edge': preview.position.y > 0.74, 'monitor-stage__pin--spider': lights.get(preview.fixture.index)?.spider }"
            :style="{ left: preview.position.x * 100 + '%', top: preview.position.y * 100 + '%', '--light': lights.get(preview.fixture.index)?.colour }"
            :data-coverage="coverage.get(preview.fixture.index)?.state" aria-hidden="true">
            <StageSpider v-if="lights.get(preview.fixture.index)?.spider" :levels="lights.get(preview.fixture.index)!.spider!" :address="formatAddress(preview.fixture.address)" />
            <span v-else class="monitor-stage__mark"><span class="studio-monitor__dot" />{{ formatAddress(preview.fixture.address) }}</span>
            <span class="monitor-stage__name">{{ preview.fixture.name }}</span>
          </div>
        </div>
        <p v-else class="studio-monitor__empty">
          <UIIcon name="geo-alt" :size="16" />{{ t('stageEmpty') }}
        </p>
      </div>
      <div v-if="pins.length" class="monitor-stage__view-details monitor-stage__foot">
        <p id="monitor-layout-note" class="studio-monitor__hint">{{ t('layoutLocalOnly') }}</p>
        <button v-if="canReset" type="button" class="monitor-stage__reset studio-monitor__button"
          data-layout-reset v-ui-interaction @click="emit('reset')">
          <UIIcon name="arrow-counterclockwise" :size="13" />{{ t('layoutReset') }}
        </button>
      </div>
      <p v-if="withoutPosition && pins.length" class="monitor-stage__foot studio-monitor__hint">{{ t('noPosition', { n: withoutPosition }) }}</p>
      <p v-if="feedback" class="monitor-stage__foot studio-monitor__hint monitor-stage__layout-hint"
        :class="{ 'monitor-stage__layout-hint--error': feedback === 'conflict' }"
        :data-layout-feedback="feedback" role="status">{{ t(feedbackLabel[feedback]) }}</p>
    </section>

    <section class="ov-card monitor-fixtures" aria-labelledby="monitor-fixtures-title">
      <div class="section__header">
        <h2 id="monitor-fixtures-title">
          {{ t('fixtures') }}
          <span v-if="!loading" class="studio-monitor__count">{{ fixtures.length }}</span>
        </h2>
        <span v-if="historical" class="studio-monitor__hint">{{ t('lastPatch') }}</span>
      </div>
      <div v-if="loading" class="monitor-fixtures__loading" aria-hidden="true">
        <span v-for="n in 2" :key="n" class="studio-monitor__skeleton" />
      </div>
      <div v-else-if="fixtures.length" class="monitor-fixtures__list">
        <button
          v-for="fixture in fixtures" :key="fixture.index" type="button"
          class="monitor-fixtures__row studio-monitor__button"
          :aria-pressed="selected === fixture.index" :data-coverage="coverage.get(fixture.index)?.state"
          @click="emit('select', fixture.index)"
        >
          <span class="ov-glow" :style="{ '--light': lights.get(fixture.index)?.colour }" aria-hidden="true" />
          <span class="monitor-fixtures__identity">
            <strong>{{ fixture.name }}</strong>
            <span v-if="fixture.profile !== fixture.name">{{ fixture.profile }}</span>
            <span class="monitor-fixtures__path">U{{ fixture.universe }} · A{{ fixtureRange(fixture) }}</span>
          </span>
          <span class="monitor-fixtures__reading">
            <span class="studio-monitor__dot" aria-hidden="true" />
            {{ coverageText(fixture.index) }}
          </span>
        </button>
      </div>
      <p v-else class="studio-monitor__empty"><UIIcon name="diagram-3" :size="16" />{{ t('noFixtures') }}</p>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import UIIcon from '../../shared/ui/UIIcon.vue'
import StageSpider from './StageSpider.vue'
import { useMonitorI18n } from './monitorStrings'
import { useMonitorStageDrag } from './useMonitorStageDrag'
import type { LayoutAvailability, LayoutFeedback } from './useMonitorPositionSave'
import type { StageViewMove } from './stageViewLayout'
import './monitor-stage-layout.scss'
import { fixturePins, fixtureRange, formatAddress, type Coverage, type MonitorFixture } from './monitorData'

const props = defineProps<{
  lights: ReadonlyMap<number, { colour?: string; spider: number[] | null }>
  fixtures: readonly MonitorFixture[]
  coverage: ReadonlyMap<number, Coverage>
  selected: number | null
  loading: boolean
  historical: boolean
  editRevision: string | null
  availability: LayoutAvailability
  canReset: boolean
  feedback: LayoutFeedback | null
}>()
const emit = defineEmits<{ select: [index: number]; move: [edit: StageViewMove]; reset: [] }>()
const { t } = useMonitorI18n()
const { preview, begin, lostCapture, click, key } =
  useMonitorStageDrag(props, index => emit('select', index), edit => emit('move', edit))
const feedbackLabel = { confirmed: 'layoutSaved', session: 'layoutSession', conflict: 'layoutConflict', reset: 'layoutResetDone' } as const
const withoutPosition = computed(() => props.fixtures.filter(f => !f.position).length)

const pins = computed(() => {
  const groups = fixturePins(props.fixtures)
  return groups.map(pin => {
    const i = pin.fixtures.findIndex(f => f.index === props.selected)
    const f = pin.fixtures[i < 0 ? 0 : i]!
    const caption = t('stagePin', { name: f.name, universe: f.universe, address: fixtureRange(f) }) + '. ' + coverageText(f.index)
    const count = pin.fixtures.length
    return { ...pin, key: pin.fixtures.map(item => item.index).join(':'), fixture: f, selected: i >= 0, next: pin.fixtures[(i + 1) % count]!.index,
      dense: groups.length > 12 || groups.some(p => p !== pin && Math.abs(p.x - pin.x) < 0.16 && Math.abs(p.y - pin.y) < 0.23),
      description: count > 1 ? caption + '. ' + t('samePosition', { n: count }) : caption }
  })
})

function coverageText(index: number) {
  const value = props.coverage.get(index)
  if (value?.state === 'unmapped') return t('unnamedMap')
  if (!value?.read) return t('noFixtureFrame')
  return t('valueCount', { read: value.read, width: value.width })
}
</script>
