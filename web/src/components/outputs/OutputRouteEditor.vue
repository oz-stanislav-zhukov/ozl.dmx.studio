<template>
  <UIModal
    id="draft-output-route"
    :title="t(index === null ? 'add' : 'edit')"
    :open="open"
    :close-on-backdrop="false"
    :close-label="t('cancel')"
    @update:open="emit('update:open', $event)"
  >
    <p class="outputs-route-editor__hint">{{ t('editHelp') }}</p>
    <form :id="formId" class="outputs-route-editor" novalidate @submit.prevent="save">
      <label :for="formId + '-type'">
        <span>{{ t('typeField') }}</span>
        <UISelect :id="formId + '-type'" v-model="protocol" :options="options" />
      </label>
      <label :for="formId + '-universe'">
        <span>{{ t('universeField') }}</span>
        <span class="ui-input-field">
          <input
            :id="formId + '-universe'" v-model.number="fields.universe" class="ui-input"
            type="number" inputmode="numeric" min="1" max="32768" step="1"
            :aria-invalid="errorKey === 'universe' || undefined"
          />
        </span>
      </label>
      <label v-if="fields.protocol === 'ftdi'" class="outputs-route-editor__wide" :for="formId + '-device'">
        <span>{{ t('deviceField') }}</span>
        <span class="ui-input-field">
          <input
            :id="formId + '-device'" v-model="fields.device" class="ui-input" type="text" placeholder="/dev/ttyUSB0"
            autocomplete="off" spellcheck="false" maxlength="256" :aria-invalid="errorKey === 'device' || undefined"
          />
        </span>
      </label>
      <template v-else-if="fields.protocol === 'udmx'">
        <label :for="formId + '-bus'">
          <span>{{ t('busField') }}</span>
          <span class="ui-input-field">
            <input
              :id="formId + '-bus'" v-model.number="fields.bus" class="ui-input"
              type="number" inputmode="numeric" min="1" max="255" step="1" :aria-invalid="errorKey === 'bus' || undefined"
            />
          </span>
        </label>
        <label :for="formId + '-address'">
          <span>{{ t('addressField') }}</span>
          <span class="ui-input-field">
            <input
              :id="formId + '-address'" v-model.number="fields.address" class="ui-input"
              type="number" inputmode="numeric" min="1" max="127" step="1" :aria-invalid="errorKey === 'address' || undefined"
            />
          </span>
        </label>
      </template>
      <label v-else class="outputs-route-editor__wide" :for="formId + '-host'">
        <span>{{ t('hostField') }}</span>
        <span class="ui-input-field">
          <input
            :id="formId + '-host'" v-model="fields.host" class="ui-input" type="text" placeholder="192.168.1.20"
            inputmode="decimal" autocomplete="off" spellcheck="false" maxlength="15"
            :aria-invalid="errorKey === 'host' || undefined"
          />
        </span>
      </label>
      <p v-if="error" class="outputs-route-editor__error outputs-route-editor__wide" role="alert">{{ error }}</p>
    </form>
    <template #footer>
      <UIButton variant="quiet" @click="emit('update:open', false)">{{ t('cancel') }}</UIButton>
      <UIButton :form="formId" type="submit" variant="primary">{{ t('saveDraft') }}</UIButton>
    </template>
  </UIModal>
</template>

<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import UIButton from '../../shared/ui/UIButton.vue'
import UIModal from '../../shared/ui/UIModal.vue'
import UISelect from '../../shared/ui/UISelect.vue'
import { useShowStore } from '../../stores/show'
import { editOutputDraft, fieldsForOutput, outputKind, outputKinds } from './outputsData'
import { useOutputsI18n } from './outputsStrings'

const props = defineProps<{ open: boolean; index: number | null }>()
const emit = defineEmits<{ 'update:open': [value: boolean] }>()
const { t } = useOutputsI18n()
const show = useShowStore()
const formId = 'draft-output-form-' + useId()
const fields = ref(fieldsForOutput())
const errorKey = ref('')
const validationDetail = ref('')
let startingDraft = ''

const protocol = computed({
  get: () => fields.value.protocol as string,
  set: value => {
    const kind = outputKind(value)
    if (kind) fields.value.protocol = kind
  },
})
const options = computed(() => outputKinds.map(value => ({ value, label: t(value === 'ftdi' ? 'editFtdi' : value) })))
const error = computed(() => validationDetail.value
  ? t('error_config', { error: validationDetail.value }) : errorKey.value ? t('error_' + errorKey.value) : '')

watch(() => props.open, open => {
  if (!open) return
  const routes = show.draft.outputs
  startingDraft = JSON.stringify(routes)
  fields.value = fieldsForOutput(props.index === null ? undefined : routes[props.index])
  errorKey.value = validationDetail.value = ''
})
watch(fields, () => { errorKey.value = validationDetail.value = '' }, { deep: true })

function save() {
  if (!props.open) return
  errorKey.value = validationDetail.value = ''
  if (JSON.stringify(show.draft.outputs) !== startingDraft) {
    errorKey.value = 'changed'
    return
  }
  const result = editOutputDraft(show.draft.outputs, props.index, fields.value)
  if (result.error) {
    errorKey.value = result.error
    return
  }
  try {
    show.setJSON('outputs', JSON.stringify(result.routes))
    emit('update:open', false)
  } catch (err) {
    validationDetail.value = err instanceof Error ? err.message : String(err)
  }
}
</script>
