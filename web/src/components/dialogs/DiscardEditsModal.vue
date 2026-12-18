<template>
  <UIModal
    :id="id"
    :title="t('dismissal.title')"
    :open="open"
    size="sm"
    :close-on-backdrop="false"
    :show-close="false"
    @update:open="$emit('update:open', $event)"
    @close="finished"
  >
    <p>{{ t('dismissal.description') }}</p>
    <template #footer>
      <UIButton data-keep-editing @click="$emit('update:open', false)">{{ t('dismissal.keep') }}</UIButton>
      <UIButton variant="danger" @click="discard">{{ t('dismissal.discard') }}</UIButton>
    </template>
  </UIModal>
</template>

<script setup lang="ts">
import { nextTick, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import UIButton from '../../shared/ui/UIButton.vue'
import UIModal from '../../shared/ui/UIModal.vue'

const props = defineProps<{ id: 'discard-json' | 'discard-settings'; open: boolean }>()
const emit = defineEmits<{ 'update:open': [open: boolean]; discard: [] }>()
const { t } = useI18n()
let confirmed = false

function discard() {
  confirmed = true
  emit('update:open', false)
}

function finished() {
  if (!confirmed) return
  confirmed = false
  emit('discard')
}

watch(() => props.open, async (open) => {
  if (!open) return
  confirmed = false
  await nextTick()
  if (props.open) {
    document.querySelector<HTMLElement>(`[data-modal-id="${props.id}"] [data-keep-editing]`)?.focus({ preventScroll: true })
  }
}, { flush: 'post' })
</script>
