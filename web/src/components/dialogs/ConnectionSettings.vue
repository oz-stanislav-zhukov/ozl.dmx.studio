<template>
  <div class="conn" :aria-busy="loading || busy !== 'none'">
    <div v-if="loading" class="conn__skeleton" aria-busy="true">
      <span class="conn__skeleton-row" /><span class="conn__skeleton-row" /><span class="conn__skeleton-row" />
    </div>

    <div v-else-if="!state" class="conn__load-error">
      <UIIcon name="warning" :size="14" />
      <span class="is-selectable">{{ loadError }}</span>
      <UIButton variant="quiet" :disabled="loading" @click="load">
        <UIIcon name="refresh" :size="13" />{{ t('connection.reload') }}
      </UIButton>
    </div>

    <template v-else-if="draft">
      <div class="conn__status">
        <span class="conn__badge" :class="state.connected ? 'conn__badge--ok' : 'conn__badge--err'">
          <UIIcon :name="state.connected ? 'check' : 'warning'" :size="13" />
          {{ state.connected ? t('connection.statusConnected') : t('connection.statusDisconnected') }}
        </span>
        <span v-if="dirty" class="conn__status-dirty">{{ t('connection.unsaved') }}</span>
        <span v-if="state.error" class="conn__status-error is-selectable">{{ state.error }}</span>
      </div>

      <div v-if="mismatch" class="conn__notice" role="status">
        <UIIcon name="info" :size="13" />
        <span>{{ t('connection.activeMismatch') }}</span>
      </div>
      <div v-if="state.restartRequired" class="conn__notice" role="status">
        <UIIcon name="info" :size="13" />
        <span>{{ t('connection.restartNotice') }}</span>
      </div>

      <div class="conn-grid">
        <div class="conn-grid__row">
          <label class="conn-grid__label" for="conn-host">
            {{ t('connection.host') }}
            <span class="conn-grid__info" v-tippy="{ content: t('connection.hostHint'), theme: 'ozl' }">
              <UIIcon name="info" :size="12" />
            </span>
          </label>
          <UIInput
            id="conn-host" v-model="draft.host" :disabled="busy !== 'none'"
            :error-message="errors.host" :placeholder="t('connection.hostPlaceholder')" autocomplete="off"
          />
        </div>
        <div class="conn-grid__row">
          <label class="conn-grid__label" for="conn-user">{{ t('connection.sshUser') }}</label>
          <UIInput id="conn-user" v-model="draft.user" :disabled="busy !== 'none'" :error-message="errors.user" autocomplete="off" />
        </div>
        <div class="conn-grid__row">
          <label class="conn-grid__label" for="conn-ssh-port">{{ t('connection.sshPort') }}</label>
          <UIInputNumber id="conn-ssh-port" v-model="draft.sshPort" :min="1" :max="65535" :step="1" :disabled="busy !== 'none'" />
          <span v-if="errors.sshPort" class="conn-grid__field-error">{{ errors.sshPort }}</span>
        </div>
      </div>

      <ConnectionAdvanced v-model="draft" :errors="errors" :disabled="busy !== 'none'" />

      <div class="conn__actions">
        <UIButton
          variant="primary" :busy="busy === 'save'" :disabled="!dirty || !formValid || busy !== 'none'"
          @click="save"
        >
          {{ t('connection.save') }}
        </UIButton>
        <UIButton variant="quiet" :busy="busy === 'reconnect'" :disabled="dirty || busy !== 'none'" @click="reconnect">
          {{ t('connection.reconnect') }}
        </UIButton>
        <UIButton variant="quiet" :busy="busy === 'test'" :disabled="!formValid || busy !== 'none'" @click="test">
          {{ t('connection.check') }}
        </UIButton>
        <UIButton variant="quiet" :disabled="busy !== 'none'" @click="resetDraft">
          {{ t('connection.resetDraft') }}
        </UIButton>
      </div>
      <p class="conn__reconnect-note">
        <UIIcon name="info" :size="12" />{{ t('connection.reconnectWarning') }}
      </p>

      <p v-if="actionError" class="conn__action-error is-selectable" role="alert">
        <UIIcon name="warning" :size="13" />{{ actionError }}
      </p>

      <div class="conn__config-path">
        <span class="conn__config-label">{{ t('connection.configPath') }}</span>
        <code class="conn__config-value is-selectable">{{ state.configPath }}</code>
        <button
          type="button" class="conn__copy"
          :aria-label="copied ? t('connection.copied') : t('connection.copy')"
          @click="copyPath"
        >
          <UIIcon :name="copied ? 'check' : 'clipboard'" :size="13" />
        </button>
      </div>

      <ConnectionDiagnostics v-if="diagnostics" :diagnostics="diagnostics" />
      <p v-if="diagError" class="conn__action-error is-selectable" role="alert">
        <UIIcon name="warning" :size="13" />{{ diagError }}
      </p>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import './ConnectionSettings.scss'
import UIButton from '../../shared/ui/UIButton.vue'
import UIIcon from '../../shared/ui/UIIcon.vue'
import UIInput from '../../shared/ui/UIInput.vue'
import UIInputNumber from '../../shared/ui/UIInputNumber.vue'
import ConnectionAdvanced from './ConnectionAdvanced.vue'
import ConnectionDiagnostics from './ConnectionDiagnostics.vue'
import {
  getConnection, saveConnection, testConnection, reconnectConnection, defaultConnection,
  type ConnectionConfig, type ConnectionState, type Diagnostics,
} from '../../services/connection'

const { t } = useI18n()

type Busy = 'none' | 'save' | 'reconnect' | 'test'

const state = ref<ConnectionState | null>(null)
const draft = ref<ConnectionConfig | null>(null)
const loading = ref(false)
const busy = ref<Busy>('none')
const loadError = ref('')
const actionError = ref('')
const diagError = ref('')
const diagnostics = ref<Diagnostics | null>(null)
const copied = ref(false)

watch(draft, () => {
  diagnostics.value = null
  diagError.value = ''
  actionError.value = ''
}, { deep: true })

function sshHint(details: string) {
  if (/REMOTE HOST IDENTIFICATION HAS CHANGED/i.test(details)) return t('connection.keyChanged')
  if (/Host key verification failed/i.test(details)) return t('connection.verifyHost')
  if (/timed out|timeout/i.test(details)) return t('connection.timeoutHint')
  return details
}

// One GET on mount; state refreshes only after explicit actions, never on a timer.
async function load() {
  loading.value = true
  loadError.value = ''
  try {
    const s = await getConnection()
    state.value = s
    if (!draft.value) draft.value = clone(s.config)
  } catch (e) {
    loadError.value = message(e)
  } finally {
    loading.value = false
  }
}
onMounted(load)

function clone(c: ConnectionConfig): ConnectionConfig { return { ...c } }
function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

const dirty = computed(() =>
  !!state.value && !!draft.value && JSON.stringify(draft.value) !== JSON.stringify(state.value.config))

defineExpose({ dirty, busy })

const mismatch = computed(() =>
  !!state.value?.active && JSON.stringify(state.value.active) !== JSON.stringify(state.value.config))

function portError(v: number): boolean {
  return !Number.isInteger(v) || v < 1 || v > 65535
}

const errors = computed(() => {
  const d = draft.value
  if (!d) return {} as Record<string, string>
  const e: Record<string, string> = {}
  if (!d.host.trim()) e.host = t('connection.requiredField')
  if (!d.user.trim()) e.user = t('connection.requiredField')
  if (portError(d.sshPort)) e.sshPort = t('connection.portRange')
  if (portError(d.localPort)) e.localPort = t('connection.portRange')
  if (portError(d.remotePort)) e.remotePort = t('connection.portRange')
  if (d.consoleEnabled) {
    if (portError(d.localConsolePort)) e.localConsolePort = t('connection.portRange')
    if (portError(d.remoteConsolePort)) e.remoteConsolePort = t('connection.portRange')
  }
  if (!Number.isInteger(d.connectTimeoutSec) || d.connectTimeoutSec < 1 || d.connectTimeoutSec > 30) e.connectTimeoutSec = t('connection.valueRange', { min: 1, max: 30 })
  if (!Number.isInteger(d.keepAliveSec) || d.keepAliveSec < 5 || d.keepAliveSec > 120) e.keepAliveSec = t('connection.valueRange', { min: 5, max: 120 })
  if (!Number.isInteger(d.keepAliveCount) || d.keepAliveCount < 1 || d.keepAliveCount > 10) e.keepAliveCount = t('connection.valueRange', { min: 1, max: 10 })
  return e
})
const formValid = computed(() => Object.keys(errors.value).length === 0)

async function save() {
  busy.value = 'save'
  actionError.value = ''
  try {
    state.value = await saveConnection(clone(draft.value!))
  } catch (e) {
    actionError.value = t('connection.saveError', { error: message(e) })
  } finally {
    busy.value = 'none'
  }
}

async function reconnect() {
  busy.value = 'reconnect'
  diagError.value = ''
  diagnostics.value = null
  actionError.value = ''
  try {
    const saved = state.value!.config
    const active = state.value!.active
    if (!active || active.host !== saved.host || active.sshPort !== saved.sshPort || active.user !== saved.user) {
      // Probe the saved destination before reconnect tears down the old tunnel.
      diagnostics.value = await testConnection(saved)
      const ssh = diagnostics.value.checks.ssh
      if (!ssh?.ok) {
        diagError.value = sshHint(ssh?.details || "SSH unavailable")
        return
      }
    }
    state.value = await reconnectConnection()
  } catch (e) {
    actionError.value = t('connection.reconnectError', { error: message(e) })
  } finally {
    busy.value = 'none'
  }
}

// Tests the DRAFT config (what the user sees), not the stale saved host.
async function test() {
  busy.value = 'test'
  diagError.value = ''
  try {
    diagnostics.value = await testConnection(clone(draft.value!))
    const ssh = diagnostics.value.checks.ssh
    if (ssh && !ssh.ok && sshHint(ssh.details) !== ssh.details) diagError.value = sshHint(ssh.details)
  } catch (e) {
    diagError.value = t('connection.testError', { error: message(e) })
  } finally {
    busy.value = 'none'
  }
}

async function resetDraft() {
  draft.value = clone(await defaultConnection())
}

let copyTimer: ReturnType<typeof setTimeout>
async function copyPath() {
  const p = state.value?.configPath
  if (!p) return
  try {
    await navigator.clipboard.writeText(p)
  } catch {
    const ta = document.createElement('textarea')
    ta.value = p
    document.body.appendChild(ta)
    ta.select()
    document.execCommand('copy')
    ta.remove()
  }
  copied.value = true
  clearTimeout(copyTimer)
  copyTimer = setTimeout(() => { copied.value = false }, 1500)
}
</script>