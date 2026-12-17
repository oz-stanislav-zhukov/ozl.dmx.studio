<template>
  <input
    ref="slider"
    :value="sliderModel"
    v-bind="$attrs"
    class="ui-slider"
    :class="{ 'ui-slider--vertical': orientation === 'vertical' }"
    :aria-orientation="orientation"
    type="range"
    :min="min"
    :max="max"
    :step="step"
    :disabled="disabled"
    @input="onSliderInput"
  />
</template>

<script setup lang="ts">
import { ref } from 'vue'

defineOptions({ inheritAttrs: false })

withDefaults(defineProps<{
  disabled?: boolean
  min?: number
  max?: number
  step?: number
  orientation?: 'horizontal' | 'vertical'
}>(), {
  disabled: false,
  min: 0,
  max: 1,
  step: 0.01,
  orientation: 'horizontal',
})

const sliderModel = defineModel<number>({ default: 0 })
const slider = ref<HTMLInputElement>()

function onSliderInput(event: Event) {
  const control = event.target as HTMLInputElement
  sliderModel.value = Number(control.value)
}

defineExpose({ focus: () => slider.value?.focus() })
</script>
