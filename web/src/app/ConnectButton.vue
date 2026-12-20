<template>
  <Transition name="connect-button">
    <button
      v-if="shown"
      type="button"
      class="ui-button connect-button"
      v-ui-interaction
      :aria-busy="busy"
      :disabled="busy"
      v-tippy="{ content: t('toolbar.connectHint'), theme: 'ozl', placement: 'bottom' }"
      @click="connect"
    >
      <span v-if="busy" class="ui-button__spinner" aria-hidden="true" />
      <i v-else class="bi bi-plug-fill" aria-hidden="true"></i>
      <span role="status">{{ t(busy ? 'toolbar.connecting' : 'toolbar.connect') }}</span>
    </button>
  </Transition>
</template>

<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { getConnection, reconnectConnection } from '../services/connection'
import { useShowStore } from '../stores/show'
import './ConnectButton.scss'

const { t } = useI18n()
const show = useShowStore()
const shown = ref(false)
const busy = ref(false)
let wait: ReturnType<typeof setTimeout> | undefined

// One late answer is not a lost console: the button comes after 2 s without it.
watch(() => show.connected, connected => {
  clearTimeout(wait)
  if (connected) shown.value = false
  else wait = setTimeout(() => { shown.value = true }, 2000)
}, { immediate: true })
onBeforeUnmount(() => clearTimeout(wait))

function reason(error: unknown) {
  const text = error instanceof Error ? error.message : String(error)
  if (/REMOTE HOST IDENTIFICATION HAS CHANGED/i.test(text)) return t('connection.keyChanged')
  if (/Host key verification failed/i.test(text)) return t('connection.verifyHost')
  if (/timed out|timeout/i.test(text)) return t('connection.timeoutHint')
  if (/Permission denied/i.test(text)) return t('toolbar.connectDenied')
  return t('connection.reconnectError', { error: text })
}

async function connect() {
  busy.value = true
  show.clearAction()
  try {
    // The same console keeps the unsaved edits: only another one needs a fresh panel.
    const { active, config } = await getConnection()
    const same = !!active && active.host === config.host && active.sshPort === config.sshPort && active.user === config.user
    const state = await reconnectConnection(!(same && show.dirty))
    if (!state.connected) throw new Error(state.error || 'SSH')
    await show.refresh()
  } catch (error) {
    show.actionError = reason(error)
  } finally {
    busy.value = false
  }
}
</script>
