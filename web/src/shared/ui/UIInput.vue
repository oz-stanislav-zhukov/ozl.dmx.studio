<template>
  <span
    class="ui-input-field"
    :class="{ 'ui-input-field--help': !!(helpText || errorMessage) }"
  >
    <input
      ref="input"
      :value="model"
      v-bind="$attrs"
      class="ui-input"
      :id="id"
      :type="type"
      :placeholder="placeholder"
      :required="required"
      :disabled="disabled"
      :autocomplete="autocomplete"
      :aria-invalid="!!errorMessage || undefined"
      @input="updateValue"
      @compositionstart="startComposition"
      @compositionend="endComposition"
    />
    <span v-if="errorMessage" class="ui-input-field__error">{{ errorMessage }}</span>
    <span v-if="helpText || errorMessage" class="ui-input-field__help" :class="{ 'ui-input-field__help--error': !!errorMessage }" v-tippy="{ content: errorMessage || helpText }">
      <UIIcon name="warning" :size="12" />
    </span>
  </span>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import UIIcon from './UIIcon.vue'

defineOptions({ inheritAttrs: false })

const props = withDefaults(defineProps<{
  id?: string
  type?: 'text' | 'password' | 'email' | 'url' | 'tel' | 'search' | 'number'
  placeholder?: string
  required?: boolean
  disabled?: boolean
  autocomplete?: string
  errorMessage?: string
  helpText?: string
}>(), {
  type: 'text',
  required: false,
  disabled: false,
})

const model = defineModel<string | number>({ required: true })
const input = ref<HTMLInputElement>()
let composing = false

function updateValue() {
  if (!composing && input.value) model.value = input.value.value
}

function startComposition() { composing = true }
function endComposition() {
  composing = false
  updateValue()
}

defineExpose({ focus: () => input.value?.focus() })
</script>
