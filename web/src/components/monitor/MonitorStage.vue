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
            :class="{ 'monitor-stage__pin--edge': pin.y > 0.74, 'monitor-stage__pin--spider': lights.get(pin.fixture.index)?.spider || lights.get(pin.fixture.index)?.bek || stage3d && lights.get(pin.fixture.index)?.strobe }"
            :style="{ left: pin.x * 100 + '%', top: pin.y * 100 + '%', '--light': lights.get(pin.fixture.index)?.colour, '--pin-scale': stageZoom * fixtureSize(pin.fixture) }"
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
            <StageModel v-if="stage3d && lights.get(pin.fixture.index)?.spider" kind="spider" :levels="spiderLook(pin.fixture.index, isFlipped(pin.fixture, 0))" :address="formatAddress(pin.fixture.address)" />
            <StageModel v-else-if="stage3d && lights.get(pin.fixture.index)?.strobe" :key="'strobe-' + pin.fixture.address" kind="strobe"
              :levels="{ ...lights.get(pin.fixture.index)!.strobe!, flipped: isFlipped(pin.fixture, 0) }" :address="formatAddress(pin.fixture.address)" />
            <StageModel v-else-if="stage3d && lights.get(pin.fixture.index)?.bek" kind="bek" :levels="lights.get(pin.fixture.index)!.bek!" :address="formatAddress(pin.fixture.address)" />
            <StageSpider v-else-if="lights.get(pin.fixture.index)?.spider" :levels="lights.get(pin.fixture.index)!.spider!" :address="formatAddress(pin.fixture.address)" :flipped="isFlipped(pin.fixture, 0)" />
            <span v-else class="monitor-stage__mark" aria-hidden="true">
              <span class="studio-monitor__dot" />
              <span>{{ formatAddress(pin.fixture.address) }}</span>
              <span v-if="pin.fixtures.length > 1" class="monitor-stage__copies">×{{ pin.fixtures.length }}</span>
            </span>
            <span v-if="!pin.dense || pin.selected" class="monitor-stage__name" aria-hidden="true">{{ pin.fixture.name }}</span>
          </button>
          <div
            v-for="copy in copies" :key="copy.key" role="img" tabindex="0"
            class="monitor-stage__pin monitor-stage__copy studio-monitor__button"
            :class="{ 'monitor-stage__pin--edge': copy.y > 0.74, 'monitor-stage__pin--spider': copy.light?.spider || copy.light?.bek || stage3d && copy.light?.strobe }"
            :style="{ left: copy.x * 100 + '%', top: copy.y * 100 + '%', '--light': copy.light?.colour, '--pin-scale': stageZoom * fixtureSize(copy.fixture) }"
            :aria-label="copy.label" v-tippy="{ content: copy.label, theme: 'ozl', placement: 'top' }"
            @pointerdown="grabCopy($event, copy)" @keydown="nudgeCopy($event, copy)"
          >
            <StageModel v-if="stage3d && copy.light?.spider" kind="spider" :levels="spiderLook(copy.fixture.index, isFlipped(copy.fixture, copy.i + 1))" :address="formatAddress(copy.fixture.address)" />
            <StageModel v-else-if="stage3d && copy.light?.strobe" :key="'strobe-' + copy.fixture.address" kind="strobe"
              :levels="{ ...copy.light!.strobe!, flipped: isFlipped(copy.fixture, copy.i + 1) }" :address="formatAddress(copy.fixture.address)" />
            <StageModel v-else-if="stage3d && copy.light?.bek" kind="bek" :levels="copy.light.bek" :address="formatAddress(copy.fixture.address)" />
            <StageSpider v-else-if="copy.light?.spider" :levels="copy.light.spider" :address="formatAddress(copy.fixture.address)" :flipped="isFlipped(copy.fixture, copy.i + 1)" />
            <span v-else class="monitor-stage__mark" aria-hidden="true"><span class="studio-monitor__dot" />{{ formatAddress(copy.fixture.address) }}</span>
          </div>
          <div v-if="preview" class="monitor-stage__pin monitor-stage__preview studio-monitor__button"
            :class="{ 'monitor-stage__pin--edge': preview.position.y > 0.74, 'monitor-stage__pin--spider': lights.get(preview.fixture.index)?.spider || stage3d && lights.get(preview.fixture.index)?.bek || stage3d && lights.get(preview.fixture.index)?.strobe }"
            :style="{ left: preview.position.x * 100 + '%', top: preview.position.y * 100 + '%', '--light': lights.get(preview.fixture.index)?.colour, '--pin-scale': stageZoom * fixtureSize(preview.fixture) }"
            :data-coverage="coverage.get(preview.fixture.index)?.state" aria-hidden="true">
            <StageModel v-if="stage3d && lights.get(preview.fixture.index)?.spider" kind="spider" :levels="spiderLook(preview.fixture.index, isFlipped(preview.fixture, 0))" :address="formatAddress(preview.fixture.address)" />
            <StageModel v-else-if="stage3d && lights.get(preview.fixture.index)?.strobe" :key="'strobe-' + preview.fixture.address" kind="strobe"
              :levels="{ ...lights.get(preview.fixture.index)!.strobe!, flipped: isFlipped(preview.fixture, 0) }" :address="formatAddress(preview.fixture.address)" />
            <StageModel v-else-if="stage3d && lights.get(preview.fixture.index)?.bek" kind="bek" :levels="lights.get(preview.fixture.index)!.bek!" :address="formatAddress(preview.fixture.address)" />
            <StageSpider v-else-if="lights.get(preview.fixture.index)?.spider" :levels="lights.get(preview.fixture.index)!.spider!" :address="formatAddress(preview.fixture.address)" />
            <span v-else class="monitor-stage__mark"><span class="studio-monitor__dot" />{{ formatAddress(preview.fixture.address) }}</span>
            <span class="monitor-stage__name">{{ preview.fixture.name }}</span>
          </div>
        </div>
        <p v-else class="studio-monitor__empty">
          <UIIcon name="geo-alt" :size="16" />{{ t('stageEmpty') }}
        </p>
      </div>
      <div v-if="pins.length" class="monitor-stage__view-details monitor-stage__foot">
        <!-- The note lives in a tooltip, not as a line of text under the plan. -->
        <span class="monitor-stage__note" tabindex="0" v-tippy="{ content: t('layoutLocalOnly'), theme: 'ozl', maxWidth: 260 }">
          <UIIcon name="info-circle" :size="13" /><span id="monitor-layout-note" class="sr-only">{{ t('layoutLocalOnly') }}</span>
        </span>
        <div class="monitor-stage__copies-step" role="group" :aria-label="t('stageZoom')">
          <span>{{ t('stageZoom') }}</span>
          <button type="button" class="studio-monitor__button" :aria-label="t('zoomOut')" :disabled="stageZoom <= SIZE_STEPS[0]!"
            v-ui-interaction @click="stepStageZoom(-1)"><UIIcon name="dash" :size="13" /></button>
          <b>{{ Math.round(stageZoom * 100) }}%</b>
          <button type="button" class="studio-monitor__button" :aria-label="t('zoomIn')" :disabled="stageZoom >= SIZE_STEPS.at(-1)!"
            v-ui-interaction @click="stepStageZoom(1)"><UIIcon name="plus" :size="13" /></button>
        </div>
        <div v-if="chosen" class="monitor-stage__copies-step" role="group" :aria-label="t('fixtureSize')">
          <span>{{ t('fixtureSize') }}</span>
          <button type="button" class="studio-monitor__button" :aria-label="t('copiesLess')" :disabled="fixtureSize(chosen) <= SIZE_STEPS[0]!"
            v-ui-interaction @click="stepFixtureSize(chosen, -1)"><UIIcon name="dash" :size="13" /></button>
          <b>{{ Math.round(fixtureSize(chosen) * 100) }}%</b>
          <button type="button" class="studio-monitor__button" :aria-label="t('copiesMore')" :disabled="fixtureSize(chosen) >= SIZE_STEPS.at(-1)!"
            v-ui-interaction @click="stepFixtureSize(chosen, 1)"><UIIcon name="plus" :size="13" /></button>
        </div>
        <div class="monitor-stage__copies-step" role="group" :aria-label="t('view3dLabel')">
          <span class="monitor-stage__flips">
            <button v-for="on in [false, true]" :key="String(on)" type="button" class="studio-monitor__button"
              :aria-pressed="stage3d === on" v-ui-interaction @click="setStage3d(on)">{{ on ? '3D' : '2D' }}</button>
          </span>
        </div>
        <div v-if="chosen" class="monitor-stage__copies-step" role="group" :aria-label="t('copies')">
          <span>{{ t('copies') }}</span>
          <UIIcon name="info-circle" :size="12" class="monitor-stage__copies-info" v-tippy="{ content: t('copiesHint'), theme: 'ozl', maxWidth: 260 }" />
          <button type="button" class="studio-monitor__button" :aria-label="t('copiesLess')" :disabled="copyCount(chosen) <= 1"
            v-ui-interaction @click="setCopyCount(chosen, copyCount(chosen) - 1)"><UIIcon name="dash" :size="13" /></button>
          <b aria-live="polite">{{ copyCount(chosen) }}</b>
          <button type="button" class="studio-monitor__button" :aria-label="t('copiesMore')" :disabled="copyCount(chosen) >= MAX_COPIES"
            v-ui-interaction @click="setCopyCount(chosen, copyCount(chosen) + 1)"><UIIcon name="plus" :size="13" /></button>
          <span class="monitor-stage__flips">
            <button v-for="n in copyCount(chosen)" :key="n" type="button" class="studio-monitor__button"
              :aria-pressed="isFlipped(chosen, n - 1)" :aria-label="t('flip') + (copyCount(chosen) > 1 ? ' ' + n : '')"
              v-tippy="{ content: t('flip') + (copyCount(chosen) > 1 ? ' ' + n : ''), theme: 'ozl' }"
              v-ui-interaction @click="toggleFlip(chosen, n - 1)">
              <UIIcon name="arrow-down-up" :size="12" /><span v-if="copyCount(chosen) > 1">{{ n }}</span>
            </button>
          </span>
        </div>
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
import { computed, defineAsyncComponent, shallowRef } from 'vue'
import UIIcon from '../../shared/ui/UIIcon.vue'
import StageSpider from './StageSpider.vue'
// Load Three.js only for a visible 3D fixture.
const StageModel = defineAsyncComponent(() => import('./StageModel.vue'))
import { useMonitorI18n } from './monitorStrings'
import { useMonitorStageDrag } from './useMonitorStageDrag'
import type { LayoutAvailability, LayoutFeedback } from './useMonitorPositionSave'
import type { StageViewMove } from './stageViewLayout'
import './monitor-stage-layout.scss'
import { fixturePins, fixtureRange, formatAddress, type StrobeValues, type BekValues, type Coverage, type MonitorFixture } from './monitorData'
import { copyCount, copyPoint, isFlipped, MAX_COPIES, placeCopy, setCopyCount, setStage3d, SIZE_STEPS, fixtureSize, stage3d, stageZoom, stepFixtureSize, stepStageZoom, toggleFlip, type CopyPoint } from './stageCopies'

const props = defineProps<{
  lights: ReadonlyMap<number, { colour?: string; spider: number[] | null; legs?: { a: number; b: number; shutter: number } | null; bek?: BekValues | null; strobe?: StrobeValues | null }>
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

function spiderLook(index: number, flipped: boolean) {
  const light = props.lights.get(index)
  return light?.spider ? { levels: light.spider, a: light.legs?.a ?? 128, b: light.legs?.b ?? 128, shutter: light.legs?.shutter ?? 0, flipped } : null
}

// The selected fixture can say how many of it hang on its address.
const chosen = computed(() => props.fixtures.find(f => f.index === props.selected && f.position) ?? null)
// While a copy is dragged, only its picture moves; it is kept on release.
const moving = shallowRef<{ key: string; point: CopyPoint } | null>(null)
const copies = computed(() => pins.value.flatMap(pin => pin.fixtures.flatMap(fixture => {
  const base = { x: pin.x, y: pin.y }, light = props.lights.get(fixture.index)
  return Array.from({ length: copyCount(fixture) - 1 }, (_, i) => {
    const key = fixture.index + '/' + i, at = moving.value?.key === key ? moving.value.point : copyPoint(fixture, i, base)
    return { key, i, base, fixture, light, x: at.x, y: at.y,
      label: t('copyOf', { name: fixture.name, address: formatAddress(fixture.address) }) }
  })
})))
type Copy = (typeof copies.value)[number]
const clamp = (n: number) => Math.min(.97, Math.max(.03, n))
function grabCopy(event: PointerEvent, copy: Copy) {
  if (event.button !== 0) return
  const pin = event.currentTarget as HTMLElement, plot = pin.parentElement!.getBoundingClientRect()
  try { pin.setPointerCapture(event.pointerId) } catch { /* the pointer is already gone */ }
  const at = (e: PointerEvent) => ({ x: clamp((e.clientX - plot.left) / plot.width), y: clamp((e.clientY - plot.top) / plot.height) })
  const move = (e: PointerEvent) => { moving.value = { key: copy.key, point: at(e) } }
  const drop = (e: PointerEvent) => {
    pin.removeEventListener('pointermove', move)
    pin.removeEventListener('pointerup', drop)
    pin.removeEventListener('pointercancel', drop)
    if (moving.value?.key === copy.key) placeCopy(copy.fixture, copy.i, e.type === 'pointerup' ? at(e) : moving.value.point, copy.base)
    moving.value = null
  }
  pin.addEventListener('pointermove', move)
  pin.addEventListener('pointerup', drop)
  pin.addEventListener('pointercancel', drop)
}
function nudgeCopy(event: KeyboardEvent, copy: Copy) {
  const step = event.shiftKey ? .05 : .01
  const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key]
  if (!d) return
  event.preventDefault()
  placeCopy(copy.fixture, copy.i, { x: clamp(copy.x + d[0]!), y: clamp(copy.y + d[1]!) }, copy.base)
}

function coverageText(index: number) {
  const value = props.coverage.get(index)
  if (value?.state === 'unmapped') return t('unnamedMap')
  if (!value?.read) return t('noFixtureFrame')
  return t('valueCount', { read: value.read, width: value.width })
}
</script>
