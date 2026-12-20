<template>
  <div class="account-public">
    <UISwitch :model-value="profile?.record !== false" :disabled="busy" @update:model-value="value => save({ record: value })">{{ copy.record }}</UISwitch>
    <div class="account-public__open">
      <UISwitch :model-value="!!profile?.open" :disabled="busy" @update:model-value="value => save({ open: value })">{{ copy.open }}</UISwitch>
      <button type="button" class="account-public__info" :aria-label="copy.openHint" v-tippy="{ content: copy.openHint, theme: 'ozl' }"><UIIcon name="info" :size="13" /></button>
    </div>
    <div v-if="profile?.open" class="account-public__link">
      <a :href="link" target="_blank" rel="noopener" v-tippy="{ content: copy.visit, theme: 'ozl' }">{{ link.slice(8) }}</a>
      <button type="button" :aria-label="copied ? copy.copied : copy.copy" v-tippy="{ content: copied ? copy.copied : copy.copy, theme: 'ozl', hideOnClick: false }" @click="copyLink"><UIIcon :name="copied ? 'check' : 'copy'" :size="13" /></button>
    </div>
    <p v-if="wrong" class="account__error" role="alert">{{ wrong }}</p>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import UIIcon from '../../shared/ui/UIIcon.vue'
import UISwitch from '../../shared/ui/UISwitch.vue'
import { errorText, useAccountStrings } from '../../i18n/account'
import { useActivityStrings } from '../../i18n/activity'
import { copyText } from '../../services/copyText'
import { account, accountCall, type AccountProfile } from '../../services/account/api'

const copy = useActivityStrings(), words = useAccountStrings()
const profile = computed(() => account.value?.profile)
const link = computed(() => 'https://ny27.ozliginus.com/@' + (profile.value?.nick ?? '').toLowerCase())
const busy = ref(false), wrong = ref(''), copied = ref(false)

async function save(change: Partial<Pick<AccountProfile, 'open' | 'record'>>) {
  if (busy.value) return
  busy.value = true
  wrong.value = ''
  try {
    const next = await accountCall('profile', change)
    if (account.value) account.value = { ...account.value, profile: next.profile }
  } catch (error) { wrong.value = errorText(words.value, error) } finally { busy.value = false }
}
function copyLink() {
  copied.value = copyText(link.value)
  setTimeout(() => { copied.value = false }, 1500)
}
</script>
