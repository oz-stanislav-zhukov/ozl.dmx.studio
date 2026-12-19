<template>
  <div class="activity-graph" @pointerleave="pointed = undefined">
    <div class="activity-graph__head">
      <p class="account__note" aria-live="off">{{ caption }}</p>
      <div class="activity-graph__modes" role="group" :aria-label="copy.mode">
        <button v-for="(label, id) in copy.modes" :key="id" type="button" :aria-pressed="mode === id" @click="mode = id">{{ label }}</button>
      </div>
    </div>
    <div class="activity-graph__plot" role="img" :aria-label="copy.title + ': ' + whole" @pointermove="point">
      <div v-if="mode === 'day'" class="activity-graph__days">
        <i v-for="(cell, index) in cells" :key="cell.day" :data-index="index" :data-strength="strength(cell.ms)" />
      </div>
      <div v-else class="activity-graph__weeks">
        <span v-for="(week, index) in cells" :key="week.day" :data-index="index"><i :style="{ height: week.ms / peak * 100 + '%' }" /></span>
      </div>
      <div class="activity-graph__months">
        <span v-for="mark in marks" :key="mark.week" :style="{ gridColumn: mark.week + 1 }">{{ month(mark.day) }}</span>
      </div>
    </div>
    <div v-if="mode === 'day'" class="activity-graph__scale" aria-hidden="true">
      {{ copy.less }}<i v-for="step in 5" :key="step" :data-strength="step - 1" />{{ copy.more }}
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { fill } from '../../i18n/account'
import { useActivityStrings } from '../../i18n/activity'
import { dayDate, duration, monthMarks, strength, yearDays, yearWeeks, type Cell, type Stats } from '../../services/account/activity'

const props = defineProps<{ stats: Stats }>()
const copy = useActivityStrings()
const { locale } = useI18n()
const mode = ref<'day' | 'week' | 'total'>('day')
const pointed = ref<number>()
watch(mode, () => { pointed.value = undefined })

const days = computed(() => yearDays(props.stats))
const cells = computed(() => mode.value === 'day' ? days.value : yearWeeks(days.value, mode.value === 'total'))
const peak = computed(() => Math.max(1, ...cells.value.map(cell => cell.ms)))
const marks = computed(() => monthMarks(props.stats.today))
const month = (day: number) => dayDate(day).toLocaleDateString(locale.value, { month: 'short', timeZone: 'UTC' })

const amount = (cell: Pick<Cell, 'ms' | 'plays'>) => duration(cell.ms, locale.value) + ', ' + copy.value.count(cell.plays)
const whole = computed(() => amount(props.stats))
const caption = computed(() => {
  const cell = pointed.value === undefined ? undefined : cells.value[pointed.value]
  if (!cell) return whole.value
  const last = mode.value === 'total' ? Math.min(cell.day + 6, props.stats.today) : cell.day
  const date = dayDate(last).toLocaleDateString(locale.value, { day: 'numeric', month: 'long', timeZone: 'UTC' })
  const when = mode.value === 'day' ? date : fill(mode.value === 'week' ? copy.value.week : copy.value.by, { date })
  return when + ': ' + amount(cell)
})
function point(event: PointerEvent) {
  const index = (event.target as HTMLElement).closest<HTMLElement>('[data-index]')?.dataset.index
  if (index !== undefined) pointed.value = Number(index)
}
</script>
