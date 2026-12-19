<template>
  <section class="bind-list" :aria-label="title">
    <header><h3>{{ title }}</h3><slot /></header>
    <ol v-if="steps.length">
      <BindStepRow
        v-for="(step, i) in steps" :key="step.id" :step="step" :banks="banks" :binds="binds" :own="own" :read="read"
        :first="i === 0" :last="i === steps.length - 1"
        @change="next => replace(i, next)" @shift="by => shift(i, by)" @drop="emit('update', steps.filter(s => s.id !== step.id))"
      />
    </ol>
    <p v-else class="bind-list__empty">{{ copy.empty }}</p>
    <div class="bind-list__add" role="group" :aria-label="copy.empty">
      <button
        v-for="kind in stepKinds" :key="kind" v-tippy="{ content: copy.hints[kind], theme: 'ozl', placement: 'bottom' }" type="button" class="bind-chip"
        :disabled="steps.length >= MAX_STEPS || (kind === 'play' ? binds.length < 2 : kind !== 'wait' && !banks.length)" @click="add(kind)"
      ><UIIcon :name="stepIcons[kind]" :size="12" />{{ copy.steps[kind] }}</button>
    </div>
  </section>
</template>

<script setup lang="ts">
import UIIcon from '../../shared/ui/UIIcon.vue'
import BindStepRow from './BindStepRow.vue'
import { useBindStrings } from '../../i18n/binds'
import { MAX_STEPS, type Bind, type BindItem, type BindStep } from '../../services/binds/model'
import type { ManualBankView } from '../fixtures/manualStrips'
import { freshStep, stepIcons, stepKinds, type FrameReader } from './bindSteps'

const props = defineProps<{
  title: string; steps: readonly BindItem[]; banks: ManualBankView[]; binds: readonly Bind[]; own: string; read: FrameReader
}>()
const emit = defineEmits<{ update: [steps: BindItem[]] }>()
const copy = useBindStrings()

function replace(index: number, next: BindItem) {
  emit('update', props.steps.map((s, i) => i === index ? next : s))
}
function shift(index: number, by: number) {
  const list = [...props.steps]
  const [step] = list.splice(index, 1)
  if (step) list.splice(index + by, 0, step)
  emit('update', list)
}
function add(kind: BindStep['kind']) {
  const last = [...props.steps].reverse().find(s => 'fixture' in s)
  const step = freshStep(kind, props.banks, props.binds, props.own, props.read, last && 'fixture' in last ? last.fixture : undefined)
  if (step) emit('update', [...props.steps, step])
}
</script>
