<template>
  <span class="ui-input-field ui-input-field--spin">
    <input
      ref="numberInput"
      :value="model"
      v-bind="$attrs"
      class="ui-input"
      type="number"
      :id="id"
      :placeholder="placeholder"
      :disabled="disabled"
      :min="min"
      :max="max"
      :step="step"
      @input="updateNumber"
    />
    <span class="ui-input-field__spin">
      <button class="ui-input-field__spin-btn" :disabled="disabled" aria-label="Increase" @click="stepNumber(1)"><UIIcon name="chevron" :size="8" class="ui-input-field__spin-up" /></button>
      <button class="ui-input-field__spin-btn" :disabled="disabled" aria-label="Decrease" @click="stepNumber(-1)"><UIIcon name="chevron" :size="8" /></button>
    </span>
  </span>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import UIIcon from './UIIcon.vue'

defineOptions({ inheritAttrs: false })

const props = withDefaults(defineProps<{
  id?: string
  placeholder?: string
  disabled?: boolean
  min?: number
  max?: number
  step?: number
}>(), {
  disabled: false,
})

const model = defineModel<number>({ required: true })
const numberInput = ref<HTMLInputElement>()

function updateNumber() {
  if (numberInput.value) model.value = numberInput.value.valueAsNumber
}

function stepNumber(direction: number) {
  const field = numberInput.value
  if (!field || field.disabled) return
  const amount = Number(field.step) > 0 ? Number(field.step) : 1
  const current = Number(field.value) || 0
  const minimum = field.min === '' ? -Infinity : Number(field.min)
  const maximum = field.max === '' ? Infinity : Number(field.max)
  field.value = String(Math.max(minimum, Math.min(maximum, Number((current + amount * direction).toFixed(8)))))
  model.value = field.valueAsNumber
  field.dispatchEvent(new Event('change', { bubbles: true }))
}

defineExpose({ focus: () => numberInput.value?.focus() })
</script>
