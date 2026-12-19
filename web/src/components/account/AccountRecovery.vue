<template>
  <section ref="root" class="account-code">
    <h4 class="settings-workbench__subheading">{{ copy.code.title }}</h4>
    <p>{{ copy.code.text }}</p>
    <output class="account-code__value is-selectable">{{ code }}</output>
    <div class="account__actions">
      <UIButton @click="copyCode"><UIIcon :name="copied ? 'check' : 'copy'" :size="13" />{{ copied ? copy.code.copied : copy.code.copy }}</UIButton>
      <UIButton variant="primary" @click="$emit('done')">{{ copy.code.done }}</UIButton>
    </div>
  </section>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import UIButton from '../../shared/ui/UIButton.vue'
import UIIcon from '../../shared/ui/UIIcon.vue'
import { useAccountStrings } from '../../i18n/account'

const props = defineProps<{ code: string }>()
defineEmits<{ done: [] }>()
const copy = useAccountStrings()
const root = ref<HTMLElement>()
const copied = ref(false)

function copyCode() {
  // The desktop window grants no clipboard permission; the copy command needs none.
  const field = document.createElement('textarea')
  field.value = props.code
  field.className = 'sr-only'
  root.value?.append(field)
  field.select()
  copied.value = document.execCommand('copy')
  field.remove()
}
</script>
