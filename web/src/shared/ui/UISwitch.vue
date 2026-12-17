<template>
  <label
    class="ui-switch"
    data-ui-control="switch"
    :class="{ 'ui-switch--disabled': disabled }"
    v-tippy="tooltip ? { content: tooltip } : undefined"
  >
    <input
      v-model="switchModel"
      v-bind="$attrs"
      :id="id"
      type="checkbox"
      role="switch"
      :disabled="disabled"
      :aria-checked="switchModel"
      :aria-invalid="invalid || undefined"
    />
    <span class="ui-switch__track" aria-hidden="true"><span class="ui-switch__thumb" /></span>
    <span v-if="$slots.default" class="ui-switch__label"><slot /></span>
  </label>
</template>

<script setup lang="ts">
defineOptions({ inheritAttrs: false })

withDefaults(defineProps<{
  id?: string
  disabled?: boolean
  invalid?: boolean
  tooltip?: string
}>(), {
  disabled: false,
  invalid: false,
  tooltip: undefined,
})

const switchModel = defineModel<boolean>({ default: false })
</script>
