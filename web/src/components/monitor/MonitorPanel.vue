<template>
  <div class="panel monitor">
    <div class="panel-title">
      <h1>{{ t('monitor.title') }}</h1>
      <p>{{ t('monitor.configured') }}: {{ show.fixtureCount }}</p>
    </div>

    <section class="section">
      <div class="section__header"><h2>{{ t('monitor.stage') }}</h2><span>{{t('monitor.diagnostic')}}</span></div>
      <div class="section__body stage">
        <svg viewBox="0 0 100 60" role="img" :aria-label="t('monitor.stage')">
          <rect x="0" y="0" width="100" height="60" fill="transparent" />
          <g
            v-for="(fixture, index) in show.draft.patch"
            :key="index"
            class="stage__fixture"
            :class="{ 'stage__fixture--selected': selected === index }"
            @click="$emit('select', index)"
          >
            <line
              :x1="fixtureX(fixture)" :y1="fixtureY(fixture)"
              :x2="fixtureX(fixture) + beamDx(fixture)" :y2="fixtureY(fixture) + beamDy(fixture)"
              stroke="var(--color-accent)" stroke-width="0.4" opacity="0.5"
            />
            <circle
              :cx="fixtureX(fixture)" :cy="fixtureY(fixture)" r="1.6"
              fill="var(--color-chrome-bg)" stroke="var(--color-border-strong)" stroke-width="0.3"
            />
            <text class="stage__label" :x="fixtureX(fixture) + 2.2" :y="fixtureY(fixture) + 0.8">
              {{ index + 1 }}
            </text>
          </g>
        </svg>
      </div>
    </section>

    <section class="section">
      <div class="section__header"><h2>{{ t('monitor.cells', { n: 1 }) }}</h2></div>
      <div class="section__body">
        <div v-if="!frame" class="empty-state">
          <UIIcon name="display" />
          <span>{{ show.connected ? t('monitor.noCells') : t('monitor.noData') }}</span>
        </div>
        <div v-else class="dmx-grid">
          <div
            v-for="value in cells"
            :key="value.index"
            class="dmx-grid__cell"
            :class="{ 'dmx-grid__cell--active': value.value > 0 }"
            :style="cellStyle(value.value)"
            :data-selectable="value.value > 0 ? '' : undefined"
          >
            {{ value.value }}
          </div>
        </div>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import UIIcon from '../../shared/ui/UIIcon.vue'
import { useShowStore } from '../../stores/show'
import type { Fixture } from '../../services/types'

defineProps<{ selected: number | null }>()
defineEmits<{ select: [index: number] }>()

const { t } = useI18n()
const show = useShowStore()

function fixtureX(fixture: Fixture): number {
  return (Number(fixture.x ?? 0.5)) * 100
}

function fixtureY(fixture: Fixture): number {
  return (Number(fixture.y ?? 0.5)) * 60
}

function beamDx(fixture: Fixture): number {
  const angle = ((Number(fixture.pan === undefined ? show.draft.pan : fixture.pan) || 0) / 65535 - 0.5) * Math.PI
  return Math.sin(angle) * 8
}

function beamDy(fixture: Fixture): number {
  const tilt = Number(fixture.tilt === undefined ? show.draft.tilt : fixture.tilt) || 0
  return (0.5 - tilt / 65535) * 8
}

// Actual DMX values from the helper only; never simulated.
const frame = computed<number[] | null>(() => {
  if (!show.connected) return null
  const frames = show.status?.frames
  if (!frames) return null
  const first = Object.values(frames)[0]
  return Array.isArray(first) ? first : null
})

const cells = computed(() => {
  const data = frame.value ?? []
  return Array.from({ length: 512 }, (_, index) => ({
    index,
    value: Math.max(0, Math.min(255, Math.round(Number(data[index]) || 0))),
  }))
})

function cellStyle(value: number) {
  if (value <= 0) return undefined
  return { background: `color-mix(in srgb, var(--color-accent) ${Math.round((value / 255) * 80)}%, transparent)` }
}
</script>
