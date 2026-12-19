<template>
  <div class="settings-group__row ny27-row">
    <div class="settings-group__text">
      <strong>{{ title }}</strong>
      <span class="ny27-row__status" role="status" :data-tone="wrong ? 'warn' : tone">{{ wrong || status }}</span>
    </div>
    <div class="ny27-row__actions">
      <slot />
      <template v-if="saved">
        <UIButton
          variant="quiet" :disabled="busy || !available" :aria-label="title + ': ' + words.replace" :aria-expanded="editing"
          v-tippy="{ content: words.replace, theme: 'ozl' }" @click="toggle"
        ><UIIcon name="pencil" :size="13" /></UIButton>
      </template>
      <UIButton
        v-if="saved || removable" variant="quiet" :disabled="busy" :aria-label="title + ': ' + words.remove"
        v-tippy="{ content: words.remove, theme: 'ozl' }" @click="$emit('clear')"
      ><UIIcon name="trash" :size="13" /></UIButton>
    </div>
    <form v-if="editing || !saved" class="ny27-row__form" @submit.prevent="submit">
      <span class="ui-input-field">
        <input
          ref="input" type="password" class="ui-input" :disabled="!available || busy" :placeholder="placeholder"
          :aria-label="title" :aria-invalid="!!wrong || undefined" maxlength="160" autocomplete="off" autocapitalize="none"
          spellcheck="false" @input="check(input?.value ?? '')" @paste="paste"
        >
      </span>
      <UIButton type="submit" variant="primary" :busy="busy" :disabled="busy || !available || !key">{{ words.save }}</UIButton>
      <small v-if="note && editing">{{ note }}</small>
    </form>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import UIButton from '../../shared/ui/UIButton.vue'
import UIIcon from '../../shared/ui/UIIcon.vue'
import './Ny27Rows.scss'

// A saved key is one quiet line; the field opens only to add or replace it.
// The raw key lives in the input alone and leaves it once, on save.
const props = defineProps<{
  title: string; status: string; tone: 'ok' | 'warn' | 'off'; placeholder: string; note?: string
  saved: boolean; available: boolean; busy: boolean; removable?: boolean
  inspect: (raw: string) => { key?: string; error?: string }
}>()
const emit = defineEmits<{ save: [key: string]; clear: [] }>()
const { locale } = useI18n()
const words = computed(() => locale.value === 'en'
  ? { save: 'Save', replace: 'Replace', remove: 'Remove from this PC' }
  : { save: 'Сохранить', replace: 'Заменить', remove: 'Удалить с этого ПК' })
const input = ref<HTMLInputElement>()
const editing = ref(false)
const wrong = ref('')
const key = shallowRef(false)

function check(raw: string) {
  const result = props.inspect(raw)
  key.value = !!result.key
  wrong.value = result.error ?? ''
  return result.key
}
function paste(event: ClipboardEvent) {
  const field = input.value
  if (!field || field.disabled || !event.clipboardData) return
  event.preventDefault()
  // Check the whole paste before the field can cut it; never keep a wrong one.
  field.value = check(event.clipboardData.getData('text/plain')) ?? ''
}
function wipe() {
  if (input.value) input.value.value = ''
  key.value = false
  wrong.value = ''
}
async function toggle() {
  wipe()
  editing.value = !editing.value
  await nextTick()
  input.value?.focus()
}
function submit() {
  const value = check(input.value?.value ?? '')
  if (!value || props.busy || !props.available) return
  wipe()
  editing.value = false
  emit('save', value)
}
onBeforeUnmount(wipe)
</script>
