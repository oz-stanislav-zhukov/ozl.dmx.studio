<template>
  <Teleport to="body">
    <div v-if="spot" ref="box" class="ui-context-menu account-menu" :style="spot" role="dialog" :aria-label="copy.title" @contextmenu.prevent @keydown="move">
      <template v-if="accounts.length">
        <div class="account-menu__head">
          <span>{{ copy.menu.accounts }}</span>
          <span v-tippy="{ content: copy.menu.hint, theme: 'ozl' }">{{ copy.menu.player }}</span>
          <span v-tippy="{ content: copy.menu.lightHint, theme: 'ozl' }">{{ copy.menu.light }}</span>
        </div>
        <div v-for="row in accounts" :key="row.login" class="account-menu__row">
          <button type="button" class="ui-context-menu__item account-menu__who" :class="{ 'account-menu__who--active': row.active }" :aria-current="row.active || undefined" :disabled="busy" @click="pick(row)">
            <AccountAvatar :src="row.avatar" :label="row.nick" :size="26" />
            <span>{{ row.nick }}<small v-if="!row.record">{{ copy.menu.off }}</small></span>
          </button>
          <button type="button" class="ui-context-menu__item account-menu__player" role="radio" :aria-checked="row.player" :aria-label="fill(copy.menu.plays, { name: row.nick })" :disabled="busy" @click="run(() => accountCall('player', { login: row.login }))">
            <span><UIIcon v-if="row.player" name="check" :size="12" /></span>
          </button>
          <button type="button" class="ui-context-menu__item account-menu__player" role="checkbox" :aria-checked="row.light" :aria-label="fill(copy.menu.lights, { name: row.nick })" :disabled="busy" @click="run(() => accountCall('light', { login: row.login }))">
            <span><UIIcon v-if="row.light" name="check" :size="12" /></span>
          </button>
        </div>
        <div class="ui-context-menu__separator" role="separator" />
      </template>
      <button type="button" class="ui-context-menu__item" @click="add"><UIIcon name="person-plus" :size="14" />{{ copy.menu.add }}</button>
      <template v-if="account?.signedIn">
        <button type="button" class="ui-context-menu__item" @click="settings"><UIIcon name="person-gear" :size="14" />{{ copy.menu.settings }}</button>
        <button type="button" class="ui-context-menu__item" :disabled="busy" @click="run(() => accountCall('logout', {}), true)"><UIIcon name="box-arrow-right" :size="14" />{{ copy.menu.logout }}</button>
      </template>
      <p v-if="wrong" class="account-menu__wrong" role="alert">{{ wrong }}</p>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref } from 'vue'
import UIIcon from '../../shared/ui/UIIcon.vue'
import { errorText, fill, useAccountStrings } from '../../i18n/account'
import { account, accountCall, addingAccount, refreshAccount, type KnownAccount } from '../../services/account/api'
import AccountAvatar from './AccountAvatar.vue'
import './account-menu.scss'

const emit = defineEmits<{ settings: [] }>()
const copy = useAccountStrings()
const box = ref<HTMLElement>(), spot = ref<Record<string, string>>(), busy = ref(false), wrong = ref('')
const accounts = computed(() => account.value?.accounts ?? [])
let opener: HTMLElement | undefined

async function toggle(from: HTMLElement) {
  if (spot.value) return hide()
  const at = from.getBoundingClientRect()
  opener = from
  wrong.value = ''
  spot.value = { left: `${at.right + 8}px`, bottom: `${Math.max(6, window.innerHeight - at.bottom)}px` }
  window.addEventListener('pointerdown', outside, true)
  window.addEventListener('keydown', escape, true)
  await nextTick()
  box.value?.querySelector('button')?.focus({ preventScroll: true })
}
function hide() {
  spot.value = undefined
  window.removeEventListener('pointerdown', outside, true)
  window.removeEventListener('keydown', escape, true)
}
function outside(event: PointerEvent) {
  const target = event.target as Node
  if (!box.value?.contains(target) && !opener?.contains(target)) hide()
}
function escape(event: KeyboardEvent) {
  if (event.key !== 'Escape') return
  event.stopPropagation()
  hide()
  opener?.focus()
}
function move(event: KeyboardEvent) {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
  event.preventDefault()
  const list = [...box.value!.querySelectorAll('button')], at = list.indexOf(document.activeElement as HTMLButtonElement)
  list[(at + (event.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length]?.focus()
}
async function run(work: () => Promise<unknown>, close = false) {
  if (busy.value) return
  busy.value = true
  wrong.value = ''
  try {
    await work()
    await refreshAccount()
    if (close) hide()
  } catch (error) { wrong.value = errorText(copy.value, error) } finally { busy.value = false }
}
// Only the account changes: nothing is loaded from the cloud.
const pick = (row: KnownAccount) => row.active ? hide() : run(() => accountCall('switch', { login: row.login }), true)
function settings() { addingAccount.value = false; hide(); emit('settings') }
function add() { hide(); emit('settings'); addingAccount.value = true }

onBeforeUnmount(hide)
defineExpose({ toggle })
</script>
