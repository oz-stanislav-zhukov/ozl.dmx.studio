<template>
  <form class="account-profile" @submit.prevent="save({ nick, name })">
    <div class="account-profile__face">
      <button type="button" class="account-profile__pick" :disabled="busy" :aria-label="copy.avatar" v-tippy="{ content: copy.avatar, theme: 'ozl' }" @click="file?.click()">
        <AccountAvatar :src="profile?.avatar" :label="accountLabel" :size="72" />
        <span class="account-profile__camera"><UIIcon name="camera" :size="13" /></span>
      </button>
      <button v-if="profile?.avatar" type="button" class="account-profile__drop" :disabled="busy" @click="save({ avatar: '' })">{{ copy.dropAvatar }}</button>
      <input ref="file" type="file" accept="image/png,image/jpeg,image/webp" class="sr-only" tabindex="-1" @change="choose">
    </div>
    <div class="account-profile__fields">
      <label><span>{{ copy.nick }}</span><UIInput v-model="nick" maxlength="40" autocomplete="off" /></label>
      <label><span>{{ copy.name }}</span><UIInput v-model="name" maxlength="60" autocomplete="off" /></label>
      <div class="account-profile__foot">
        <span class="account__note">{{ copy.login }}: {{ account?.login }}</span>
        <UIButton v-if="edited" type="submit" variant="primary" :busy="busy">{{ copy.save }}</UIButton>
      </div>
      <p v-if="wrong" class="account__error" role="alert">{{ wrong }}</p>
    </div>
  </form>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import UIButton from '../../shared/ui/UIButton.vue'
import UIIcon from '../../shared/ui/UIIcon.vue'
import UIInput from '../../shared/ui/UIInput.vue'
import { errorText, useAccountStrings } from '../../i18n/account'
import { account, accountCall, accountLabel, type AccountProfile } from '../../services/account/api'
import { avatarFrom } from '../../services/account/avatar'
import AccountAvatar from './AccountAvatar.vue'

const copy = useAccountStrings()
const profile = computed(() => account.value?.profile)
const nick = ref(''), name = ref(''), busy = ref(false), wrong = ref('')
const file = ref<HTMLInputElement>()
const edited = computed(() => !!profile.value && (nick.value.trim() !== profile.value.nick || name.value.trim() !== profile.value.name))
// Saving an avatar must not undo what is being typed.
watch(profile, (next, old) => {
  if (!old || nick.value === old.nick) nick.value = next?.nick ?? ''
  if (!old || name.value === old.name) name.value = next?.name ?? ''
}, { immediate: true })

async function save(change: Partial<AccountProfile>) {
  if (busy.value) return
  busy.value = true
  wrong.value = ''
  try {
    const next = await accountCall('profile', change)
    if (account.value) account.value = { ...account.value, profile: next.profile }
    if (change.nick !== undefined) { nick.value = next.profile.nick; name.value = next.profile.name }
  } catch (error) { wrong.value = errorText(copy.value, error) } finally { busy.value = false }
}
async function choose() {
  const picture = file.value?.files?.[0]
  if (file.value) file.value.value = ''
  if (!picture) return
  try { await save({ avatar: await avatarFrom(picture) }) } catch { wrong.value = copy.value.errors['invalid-avatar']! }
}
</script>
