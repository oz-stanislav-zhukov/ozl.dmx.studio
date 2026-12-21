<template>
  <nav class="rail" :aria-label="t('menu.view')">
    <button
      v-for="item in items"
      :key="item.id"
      type="button"
      class="rail__btn"
      :class="{ 'rail__btn--active': active === item.id }"
      :aria-label="item.label"
      :aria-current="active === item.id ? 'page' : undefined"
      v-tippy="{ content: item.label, theme: 'ozl ozl-rail', placement: 'right' }"
      v-ui-interaction
      @click="$emit('select', item.id)"
    >
      <UIIcon :name="item.icon" :size="16" />
      <span v-if="item.id === 'ny27' && unseenOrders" class="rail__badge" aria-hidden="true">{{ unseenOrders > 99 ? '99+' : unseenOrders }}</span>
    </button>
    <span class="rail__spacer" />
    <button
      v-if="account?.accounts?.length"
      type="button"
      class="rail__btn rail__share"
      :aria-pressed="account.stageSound === true"
      :aria-label="accountCopy.stageSound[account.stageSound === true ? 'on' : 'off']"
      v-tippy="{ content: `<b>${accountCopy.stageSound[account.stageSound === true ? 'on' : 'off']}</b><br>${accountCopy.stageSound.hint}`, allowHTML: true, theme: 'ozl ozl-rail', placement: 'right', maxWidth: 280 }"
      v-ui-interaction
      :disabled="sounding"
      @click="toggleStageSound"
    >
      <UIIcon :name="account.stageSound === true ? 'soundwave' : 'volume-mute'" :size="16" />
    </button>
    <button
      v-if="account?.accounts?.length"
      type="button"
      class="rail__btn rail__share"
      :aria-pressed="account.stageLight === true"
      :aria-label="accountCopy.stageLight[account.stageLight === true ? 'on' : 'off']"
      v-tippy="{ content: `<b>${accountCopy.stageLight[account.stageLight === true ? 'on' : 'off']}</b><br>${accountCopy.stageLight.hint}`, allowHTML: true, theme: 'ozl ozl-rail', placement: 'right', maxWidth: 280 }"
      v-ui-interaction
      :disabled="staging"
      @click="toggleStageLight"
    >
      <UIIcon :name="account.stageLight === true ? 'broadcast' : 'lightbulb-off'" :size="16" />
    </button>
    <button
      v-if="account?.accounts?.length"
      type="button"
      class="rail__btn rail__share"
      :aria-pressed="account.share !== false"
      :aria-label="accountCopy.share[account.share !== false ? 'on' : 'off']"
      v-tippy="{ content: `<b>${accountCopy.share[account.share !== false ? 'on' : 'off']}</b><br>${accountCopy.share.hint}`, allowHTML: true, theme: 'ozl ozl-rail', placement: 'right', maxWidth: 280 }"
      v-ui-interaction
      :disabled="sharing"
      @click="toggleShare"
    >
      <UIIcon :name="account.share !== false ? 'cloud-arrow-up' : 'cloud-slash'" :size="16" />
    </button>
    <button
      v-if="hasAccounts"
      type="button"
      class="rail__btn"
      :aria-label="accountLabel || accountCopy.title"
      v-tippy="{ content: accountLabel || accountCopy.title, theme: 'ozl ozl-rail', placement: 'right' }"
      v-ui-interaction
      aria-haspopup="dialog"
      @click="openAccount"
      @contextmenu.prevent="openAccount"
    >
      <AccountAvatar v-if="account?.signedIn" :src="account.profile?.avatar" :label="accountLabel" :size="22" />
      <UIIcon v-else name="person-circle" :size="16" />
    </button>
    <button
      type="button"
      class="rail__btn"
      :aria-label="t('menu.settings')"
      v-tippy="{ content: t('menu.settings'), theme: 'ozl ozl-rail', placement: 'right' }"
      v-ui-interaction
      @click="$emit('settings')"
    >
      <UIIcon name="settings" :size="16" />
    </button>
    <AccountMenu ref="accountMenu" @settings="$emit('account')" />
  </nav>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import UIIcon from '../shared/ui/UIIcon.vue'
import { useManualStrings } from '../i18n/manualFixtures'
import { ny27Copy, ny27Icon } from '../components/ny27/ny27'
import { unseenOrders } from '../components/ny27/ordersWatch'
import { lightLooksCopy } from '../i18n/lightLooks'
import AccountMenu from '../components/account/AccountMenu.vue'
import AccountAvatar from '../components/account/AccountAvatar.vue'
import { useAccountStrings } from '../i18n/account'
import { startStageSound } from '../services/stageSound'
import { account, accountCall, accountLabel, hasAccounts } from '../services/account/api'
import './activity-rail.scss'

defineProps<{ active: string }>()
const emit = defineEmits<{ select: [id: string]; settings: []; account: [] }>()

const { t, locale } = useI18n()
const accountCopy = useAccountStrings()
const manualCopy = useManualStrings()
const accountMenu = ref<InstanceType<typeof AccountMenu>>()

const sharing = ref(false)
async function toggleShare() {
  if (!account.value) return
  sharing.value = true
  try {
    const { share } = await accountCall('share', { on: account.value.share === false })
    if (account.value) account.value = { ...account.value, share }
  } catch { /* stays as it was */ } finally { sharing.value = false }
}

const sounding = ref(false)
async function toggleStageSound() {
  if (!account.value) return
  sounding.value = true
  try {
    const { stageSound } = await accountCall('stageSound', { on: account.value.stageSound !== true })
    if (account.value) account.value = { ...account.value, stageSound }
  } catch { /* stays as it was */ } finally { sounding.value = false }
}
startStageSound()

const staging = ref(false)
async function toggleStageLight() {
  if (!account.value) return
  staging.value = true
  try {
    const { stageLight } = await accountCall('stageLight', { on: account.value.stageLight !== true })
    if (account.value) account.value = { ...account.value, stageLight }
  } catch { /* stays as it was */ } finally { staging.value = false }
}

function openAccount(event: MouseEvent) {
  if (account.value?.accounts?.length) void accountMenu.value?.toggle(event.currentTarget as HTMLElement)
  else emit('account')
}

// Single section selector; Overview is the default entry.
const items = computed(() => [
  { id: 'engineos', label: t('panels.engineOs'), icon: 'vinyl' },
  { id: 'overview', label: t('panels.overview'), icon: 'speedometer2' },
  { id: 'fixtures', label: t('panels.fixtures'), icon: 'lamp' },
  { id: 'looks', label: lightLooksCopy(locale.value).title, icon: 'stars' },
  { id: 'monitor', label: t('panels.monitor'), icon: 'display' },
  { id: 'manualfixtures', label: manualCopy.value.title, icon: 'hand-index-thumb' },
  { id: 'ny27', label: ny27Copy(locale.value).title + (unseenOrders.value ? ' · ' + unseenOrders.value : ''), icon: ny27Icon },
])
</script>
