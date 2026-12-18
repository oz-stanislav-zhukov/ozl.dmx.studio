<template>
  <UIModal
    :id="`json-${kind}`"
    :title="title"
    :open="open"
    :before-close="allowClose"
    size="lg"
    :close-label="t('dialogs.cancel')"
    @update:open="$emit('update:open', $event)"
  >
    <div class="json-editor">
      <textarea
        ref="editor"
        v-model="text"
        spellcheck="false"
        :aria-invalid="!!error"
        @keydown.ctrl.enter="apply"
      />
      <span v-if="error" class="json-editor__error">{{ error }}</span>
    </div>
    <template #footer>
      <UIButton variant="quiet" @click="cancel">{{ t('dialogs.cancel') }}</UIButton>
      <UIButton variant="primary" @click="apply">{{ t('dialogs.applyJson') }}</UIButton>
    </template>
  </UIModal>
  <DiscardEditsModal id="discard-json" v-model:open="discardOpen" @discard="$emit('update:open', false)" />
</template>

<script setup lang="ts">
import { computed, ref, watch, nextTick } from 'vue'
import { useI18n } from 'vue-i18n'
import UIModal from '../../shared/ui/UIModal.vue'
import UIButton from '../../shared/ui/UIButton.vue'
import DiscardEditsModal from './DiscardEditsModal.vue'
import { useShowStore } from '../../stores/show'

const props = defineProps<{ open: boolean; kind: 'outputs' | 'patch' }>()
const emit = defineEmits<{ 'update:open': [open: boolean] }>()

const { t } = useI18n()
const show = useShowStore()

const text = ref('')
const initialText = ref('')
const discardOpen = ref(false)
const error = ref('')
const editor = ref<HTMLTextAreaElement | null>(null)

const title = computed(() => (props.kind === 'outputs' ? t('dialogs.jsonOutputsTitle') : t('dialogs.jsonPatchTitle')))

watch(() => props.open, (open) => {
  error.value = ''
  discardOpen.value = false
  if (open) {
    initialText.value = JSON.stringify(
      props.kind === 'outputs' ? show.draft.outputs : show.draft.patch,
      null,
      2,
    )
    text.value = initialText.value
    nextTick(() => editor.value?.focus())
  }
})

function allowClose() {
  if (text.value === initialText.value) return true
  discardOpen.value = true
  return false
}

function cancel() {
  if (allowClose()) emit('update:open', false)
}

function apply() {
  error.value = ''
  try {
    show.setJSON(props.kind, text.value)
    emit('update:open', false)
  } catch (err) {
    error.value = t('dialogs.jsonInvalid', { error: err instanceof Error ? err.message : String(err) })
  }
}
</script>