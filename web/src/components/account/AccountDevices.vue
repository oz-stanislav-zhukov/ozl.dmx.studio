<template>
  <section class="account-devices">
    <h4 v-if="account?.devices?.length" class="settings-workbench__subheading">{{ copy.devices }}</h4>
    <ul>
      <li v-for="device in account?.devices" :key="device.id">
        <UIIcon name="laptop" :size="14" />
        <span>{{ device.name }}</span>
        <span class="account__note">{{ device.current ? copy.here : stamp(device.seen, locale) }}</span>
        <UIButton v-if="!device.current" variant="quiet" :disabled="busy" @click="run(() => accountCall('dropDevice', { id: device.id }))">{{ copy.drop }}</UIButton>
      </li>
    </ul>
    <form v-if="changing" class="account-auth" @submit.prevent="changePassword">
      <label><span>{{ copy.oldPassword }}</span><UIInput v-model="old" type="password" required autocomplete="current-password" maxlength="200" /></label>
      <label><span>{{ copy.newPassword }}</span><UIInput v-model="next" type="password" required minlength="8" autocomplete="new-password" maxlength="200" :placeholder="copy.passwordHint" /></label>
      <div class="account__actions">
        <UIButton variant="quiet" :disabled="busy" @click="toggle">{{ copy.confirm.cancel }}</UIButton>
        <UIButton type="submit" variant="primary" :busy="busy">{{ copy.save }}</UIButton>
      </div>
    </form>
    <div v-else class="account__actions">
      <UIButton variant="quiet" :disabled="busy" @click="toggle">{{ copy.changePassword }}</UIButton>
      <UIButton variant="quiet" :disabled="busy" @click="run(() => accountCall('logout', {}))"><UIIcon name="box-arrow-right" :size="13" />{{ copy.logout }}</UIButton>
    </div>
    <p v-if="note" class="account__note" role="status">{{ note }}</p>
    <p v-if="wrong" class="account__error" role="alert">{{ wrong }}</p>
  </section>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import UIButton from '../../shared/ui/UIButton.vue'
import UIIcon from '../../shared/ui/UIIcon.vue'
import UIInput from '../../shared/ui/UIInput.vue'
import { errorText, stamp, useAccountStrings } from '../../i18n/account'
import { account, accountCall, refreshAccount } from '../../services/account/api'

const copy = useAccountStrings()
const { locale } = useI18n()
const busy = ref(false), changing = ref(false), old = ref(''), next = ref(''), wrong = ref(''), note = ref('')

function toggle() { changing.value = !changing.value; old.value = next.value = wrong.value = note.value = '' }
async function run(work: () => Promise<unknown>) {
  if (busy.value) return false
  busy.value = true
  wrong.value = note.value = ''
  try { await work(); await refreshAccount(); return true } catch (error) { wrong.value = errorText(copy.value, error); return false } finally { busy.value = false }
}
async function changePassword() {
  if (!await run(() => accountCall('password', { old: old.value, password: next.value }))) return
  toggle()
  note.value = copy.value.passwordChanged
}
</script>
