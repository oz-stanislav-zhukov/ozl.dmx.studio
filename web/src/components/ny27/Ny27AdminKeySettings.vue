<template>
  <section v-if="api" class="ny27-key-settings" aria-labelledby="ny27-admin-key-label">
    <form class="ny27-key-settings__form" @submit.prevent="save">
      <label class="settings-workbench__subheading" id="ny27-admin-key-label" for="ny27-admin-key">{{ copy.keyLabel }}</label>
      <p id="ny27-admin-key-hint">{{ copy.keyHint }}</p>
      <div class="ny27-key-settings__entry">
        <span class="ui-input-field">
          <input
            id="ny27-admin-key"
            ref="input"
            type="password"
            class="ui-input"
            :disabled="!report?.available || !!working"
            :placeholder="copy.keyPlaceholder"
            :aria-invalid="invalidInput || (format === 'empty' && (report?.code === 'invalid-key' || report?.code === 'rejected')) || undefined"
            aria-describedby="ny27-admin-key-hint ny27-admin-key-status"
            maxlength="64"
            autocomplete="off"
            autocapitalize="none"
            spellcheck="false"
            @input="inspect"
            @paste="paste"
          />
        </span>
        <UIButton type="submit" variant="primary" :busy="working === 'save'" :disabled="!!working || !report?.available || !valid">
          {{ copy.save }}
        </UIButton>
      </div>
    </form>

    <p id="ny27-admin-key-status" class="ny27-key-settings__status" role="status" :data-code="report?.code" :data-input-state="format">
      {{ statusText }}
    </p>
    <p>{{ copy.security }}</p>

    <div class="ny27-key-settings__actions">
      <a class="ui-button ui-button--quiet" :href="ny27AdminUrl" target="_blank" rel="noopener noreferrer">
        <UIIcon name="box-arrow-up-right" :size="13" />
        {{ copy.open }}
      </a>
      <UIButton
        v-if="report?.saved || report?.code === 'session-error'"
        variant="quiet"
        :busy="working === 'clear'"
        :disabled="!!working"
        @click="clear"
      >
        {{ copy.clear }}
      </UIButton>
    </div>
    <p>{{ copy.keepPassword }}</p>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import UIButton from '../../shared/ui/UIButton.vue'
import UIIcon from '../../shared/ui/UIIcon.vue'
import { ny27AdminUrl } from './ny27'
import { getNy27AdminControl, useNy27AdminSettingsCopy, type AdminKeyReport } from './ny27AdminSettings'
import { inspectAdminKeyInput, type AdminKeyInputState } from './ny27AdminKeyInput'
import './Ny27AdminKeySettings.scss'

const api = getNy27AdminControl()
const copy = useNy27AdminSettingsCopy()
const input = ref<HTMLInputElement>()
const format = ref<AdminKeyInputState>('empty')
const valid = computed(() => format.value === 'valid')
const invalidInput = computed(() => format.value !== 'empty' && !valid.value)
const working = ref<'save' | 'clear' | null>(null)
const report = ref<AdminKeyReport>()
let mounted = true

const statusText = computed(() => {
  const text = copy.value
  if (working.value === 'save') return text.saving
  if (working.value === 'clear') return text.clearing
  if (format.value !== 'empty') return text.input[format.value]
  const value = report.value
  if (!value) return text.loading
  if (value.code === 'idle') {
    return !value.available ? text['storage-unavailable'] : value.saved ? text.saved : text.idle
  }
  return text[value.code] ?? text['protocol-error']
})

function inspect() {
  format.value = inspectAdminKeyInput(input.value?.value ?? '').state
}

function paste(event: ClipboardEvent) {
  const field = input.value
  if (!field || field.disabled || !event.clipboardData) return
  event.preventDefault()
  const pasted = inspectAdminKeyInput(event.clipboardData.getData('text/plain'))
  // Handle the user's explicit paste before a password input can silently
  // truncate it or remove embedded CR/LF. Never keep a wrong pasted secret.
  field.value = pasted.state === 'valid' ? pasted.key : ''
  format.value = pasted.state
}

function wipe() {
  if (input.value) input.value.value = ''
  format.value = 'empty'
}

function showError() {
  report.value = { code: 'session-error', saved: report.value?.saved ?? false, available: report.value?.available ?? true }
}

async function save() {
  if (!api || !report.value?.available || working.value || !valid.value || !input.value) return
  const value = inspectAdminKeyInput(input.value.value)
  if (value.state !== 'valid') {
    format.value = value.state
    return
  }
  const key = value.key
  wipe() // Never retain a raw key in component state, localStorage or a failed form.
  working.value = 'save'
  try {
    const next = await api.save(key)
    if (mounted) report.value = next
  } catch {
    if (mounted) showError()
  } finally {
    if (mounted) working.value = null
  }
}

async function clear() {
  if (!api || working.value) return
  wipe()
  working.value = 'clear'
  try {
    const next = await api.clear()
    if (mounted) report.value = next
  } catch {
    if (mounted) showError()
  } finally {
    if (mounted) working.value = null
  }
}

onMounted(async () => {
  if (!api) return
  try {
    const next = await api.get()
    if (mounted) report.value = next
  } catch {
    if (mounted) showError()
  }
})
onBeforeUnmount(() => {
  mounted = false
  wipe()
})
</script>
