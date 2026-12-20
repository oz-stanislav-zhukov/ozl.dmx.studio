<template>
  <div class="settings-group__row">
    <strong>Numark · EngineX <small role="status"> · {{ status }}</small></strong>
    <div class="music-apps__actions">
      <UIButton variant="quiet" @click="openConsole">{{ copy.consoleOpen }}</UIButton>
      <UIButton v-if="saved" variant="quiet" :disabled="busy" @blur="confirm = false" @click="clear">
        {{ confirm ? copy.confirm : copy.clear }}
      </UIButton>
      <UIButton v-if="!connected || !saved" :disabled="busy" :aria-expanded="open" @click="open = !open">
        <UIIcon name="box-arrow-in-right" :size="14" />{{ copy.signIn }}
      </UIButton>
    </div>
  </div>
  <form v-if="open" class="music-apps__key" @submit.prevent="save">
    <label for="music-console-code">{{ copy.accessCode }}</label>
    <div class="music-apps__actions">
      <UIInput id="music-console-code" v-model="code" type="password" autocomplete="off" maxlength="32"
        :disabled="busy" aria-describedby="music-console-help" />
      <UIButton type="submit" :disabled="busy || !String(code).trim()">{{ copy.accessSave }}</UIButton>
    </div>
    <small id="music-console-help">{{ copy.accessHint }}</small>
  </form>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import UIButton from '../../shared/ui/UIButton.vue'
import UIIcon from '../../shared/ui/UIIcon.vue'
import UIInput from '../../shared/ui/UIInput.vue'
import { music, useMusicCopy } from './music'

const copy = useMusicCopy()
const status = ref(copy.value.checking)
const saved = ref(false), connected = ref(false), busy = ref(false), open = ref(false), confirm = ref(false)
const code = ref<string | number>('')

type Answer = { saved?: boolean; connected?: boolean; error?: string } | null | undefined
function show(answer: Answer) {
  connected.value = !!answer?.connected
  const errors: Record<string, string> = { wrong: copy.value.accessWrong, locked: copy.value.accessLocked,
    storage: copy.value.storage, offline: copy.value.offline }
  status.value = connected.value ? copy.value.connected : answer ? errors[answer.error ?? ''] ?? copy.value.notConnected : copy.value.offline
  if (answer?.saved !== undefined) saved.value = answer.saved
}
async function run(task: () => Promise<Answer> | undefined) {
  busy.value = true
  try { show(await task()?.catch(() => null)) } finally { busy.value = false }
}
async function save() {
  const value = String(code.value).trim()
  code.value = ''
  await run(() => music?.action('console-save', undefined, value))
  if (connected.value) open.value = false
}
function clear() {
  if (!confirm.value) { confirm.value = true; return }
  confirm.value = false
  void run(() => music?.action('console-clear'))
}
function openConsole() { void music?.action('console').catch(() => { status.value = copy.value.failed }) }
onMounted(() => run(() => music?.action('console-status')))
</script>
