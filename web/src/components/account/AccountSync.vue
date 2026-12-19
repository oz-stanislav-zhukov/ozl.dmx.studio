<template>
  <section class="account-sync">
    <div class="account-sync__main">
      <UIButton variant="primary" :busy="busy === 'upload'" :disabled="blocked" @click="upload()"><UIIcon name="cloud-arrow-up" :size="15" />{{ copy.upload }}</UIButton>
      <UIButton :busy="busy === 'load'" :disabled="blocked || !latest" @click="latest && ask({ kind: 'load', version: latest })"><UIIcon name="cloud-arrow-down" :size="15" />{{ copy.download }}</UIButton>
    </div>
    <p class="account__note" role="status">
      <template v-if="account?.offline">{{ errorText(copy, { code: account.offline }) }}</template>
      <template v-else-if="done">{{ copy.uploaded }}</template>
      <template v-else>{{ latest ? fill(copy.latest, about(latest)) : copy.empty }}</template>
    </p>
    <div v-if="question" class="account-sync__ask" role="alertdialog" :aria-label="question.text">
      <p>{{ question.text }}</p>
      <div class="account__actions">
        <UIButton variant="quiet" :disabled="!!busy" @click="pending = undefined">{{ copy.confirm.cancel }}</UIButton>
        <UIButton variant="primary" :busy="!!busy" @click="question.run">{{ question.action }}</UIButton>
      </div>
    </div>
    <p v-if="wrong" class="account__error" role="alert">{{ wrong }}</p>

    <form v-if="account?.sshLocked" class="account-sync__ssh" @submit.prevent="unlock">
      <strong>{{ copy.ssh.title }}</strong>
      <p class="account__note">{{ copy.ssh.text }}</p>
      <div class="account-sync__line">
        <UIInput v-model="passphrase" type="password" required autocomplete="off" :aria-label="copy.ssh.title" />
        <UIButton type="submit" variant="primary" :busy="busy === 'ssh'" :disabled="!!busy">{{ copy.ssh.open }}</UIButton>
      </div>
    </form>

    <button v-if="account?.undo" type="button" class="account-sync__undo" :disabled="!!busy || !!pending" @click="ask({ kind: 'undo' })">
      <UIIcon name="arrow-counterclockwise" :size="13" />{{ copy.undo }}<span>{{ fill(copy.undoHint, { time: stamp(account.undo, locale) }) }}</span>
    </button>
    <details v-if="versions.length > 1" class="account-sync__versions">
      <summary><UIIcon name="chevron" :size="11" />{{ copy.versions }}<span>{{ versions.length - 1 }}</span></summary>
      <ul>
        <li v-for="version in versions.slice(1)" :key="version.id">
          <span>{{ stamp(version.created, locale) }}</span><span class="account__note">{{ version.device }}</span>
          <UIButton variant="quiet" :disabled="blocked" @click="ask({ kind: 'load', version })">{{ copy.load }}</UIButton>
        </li>
      </ul>
    </details>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import UIButton from '../../shared/ui/UIButton.vue'
import UIIcon from '../../shared/ui/UIIcon.vue'
import UIInput from '../../shared/ui/UIInput.vue'
import { errorText, fill, stamp, useAccountStrings } from '../../i18n/account'
import { account, accountCall, refreshAccount, type Mine, type Version } from '../../services/account/api'
import { localSettings, settle } from '../../services/account/transfer'
import { reconnectConnection } from '../../services/connection'
import { useShowStore } from '../../stores/show'

type Pending = { kind: 'load' | 'newer'; version: Version } | { kind: 'undo' }

const show = useShowStore()
const copy = useAccountStrings()
const { locale } = useI18n()
const busy = ref<'upload' | 'load' | 'ssh' | ''>(''), wrong = ref(''), done = ref(false)
const pending = ref<Pending>(), passphrase = ref('')
const versions = computed(() => account.value?.snapshots ?? [])
const latest = computed(() => versions.value[0])
const blocked = computed(() => !!busy.value || !!pending.value || !!account.value?.offline)
const about = (version: Version) => ({ time: stamp(version.created, locale.value), device: version.device })

const question = computed(() => {
  const item = pending.value, text = copy.value.confirm
  if (!item) return undefined
  if (item.kind === 'undo') return { text: text.undo, action: copy.value.undo, run: () => load() }
  if (item.kind === 'newer') return { text: fill(text.newer, about(item.version)), action: text.overwrite, run: () => upload(true) }
  return { text: fill(text.load, about(item.version)), action: copy.value.load, run: () => load(item.version) }
})
function ask(next: Pending) { wrong.value = ''; done.value = false; pending.value = next }
// Without a controller the show here is only a blank default, so it stays out.
const mine = (): Mine => ({ local: localSettings(), show: show.status ? show.draft : null })

async function run(kind: 'upload' | 'load' | 'ssh', work: () => Promise<unknown>) {
  if (busy.value) return
  busy.value = kind
  wrong.value = ''
  done.value = false
  try { await work() } catch (error) {
    wrong.value = errorText(copy.value, error)
    pending.value = undefined
    void refreshAccount()
  } finally { busy.value = '' }
}
const upload = (force = false) => run('upload', async () => {
  const reply = await accountCall('upload', { ...mine(), force })
  pending.value = reply.conflict ? { kind: 'newer', version: reply.conflict } : undefined
  if (reply.conflict) return
  await refreshAccount()
  done.value = true
})
const load = (version?: Version) => run('load', async () =>
  settle(await (version ? accountCall('download', { ...mine(), id: version.id }) : accountCall('undo', mine()))))
const unlock = () => run('ssh', async () => {
  try { await accountCall('unlockSsh', { passphrase: passphrase.value }) } finally { passphrase.value = '' }
  await refreshAccount()
  await reconnectConnection().catch(() => {})
})
</script>
