<template>
  <form class="account-auth" @submit.prevent="submit">
    <div class="account-auth__tabs" role="group" :aria-label="copy.title">
      <button v-for="id in modes" :key="id" type="button" class="account-auth__tab" :aria-pressed="mode === id" @click="pick(id)">{{ copy.tabs[id] }}</button>
    </div>
    <label v-if="mode === 'register'"><span>{{ copy.invite }}</span>
      <UIInput v-model="invite" required autocomplete="off" spellcheck="false" maxlength="40" placeholder="XXXX-XXXX-XXXX" /></label>
    <label><span>{{ copy.login }}</span>
      <UIInput v-model="login" required autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="32" :placeholder="mode === 'register' ? copy.loginHint : undefined" /></label>
    <label v-if="mode === 'recover'"><span>{{ copy.recovery }}</span>
      <UIInput v-model="recovery" required autocomplete="off" spellcheck="false" maxlength="60" /></label>
    <label><span>{{ mode === 'recover' ? copy.newPassword : copy.password }}</span>
      <UIInput
        v-model="password" type="password" required maxlength="200" :minlength="mode === 'login' ? undefined : 8"
        :autocomplete="mode === 'login' ? 'current-password' : 'new-password'" :placeholder="mode === 'login' ? undefined : copy.passwordHint"
      /></label>
    <p v-if="wrong" class="account__error" role="alert">{{ wrong }}</p>
    <div class="account__actions"><UIButton type="submit" variant="primary" :busy="busy">{{ copy.submit[mode] }}</UIButton></div>
  </form>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import UIButton from '../../shared/ui/UIButton.vue'
import UIInput from '../../shared/ui/UIInput.vue'
import { errorText, useAccountStrings } from '../../i18n/account'
import { accountCall, addingAccount, refreshAccount } from '../../services/account/api'

const emit = defineEmits<{ registered: [code: string] }>()
const copy = useAccountStrings()
const modes = ['login', 'register', 'recover'] as const
const mode = ref<typeof modes[number]>('login')
const login = ref(''), password = ref(''), invite = ref(''), recovery = ref('')
const busy = ref(false), wrong = ref('')

function pick(next: typeof modes[number]) { mode.value = next; password.value = ''; wrong.value = '' }
async function submit() {
  if (busy.value) return
  busy.value = true
  wrong.value = ''
  const who = { login: login.value, password: password.value }
  try {
    if (mode.value === 'login') await accountCall('login', who)
    else if (mode.value === 'recover') await accountCall('recover', { ...who, recovery: recovery.value })
    else emit('registered', (await accountCall('register', { ...who, invite: invite.value })).recovery)
    password.value = ''
    await refreshAccount()
    addingAccount.value = false
  } catch (error) { wrong.value = errorText(copy.value, error) } finally { busy.value = false }
}
</script>
