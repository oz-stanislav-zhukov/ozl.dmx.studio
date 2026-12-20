<template>
  <div class="account">
    <AccountRecovery v-if="recoveryCode" :code="recoveryCode" @done="recoveryCode = ''" />
    <p v-else-if="!account" class="account__note" aria-busy="true">…</p>
    <template v-else-if="account.signedIn && !addingAccount">
      <AccountProfile :key="account.login" />
      <AccountSync :key="account.login" />
      <AccountActivity :key="account.login" />
      <AccountDevices :key="account.login" />
    </template>
    <p v-else-if="account.available === false" class="account__error" role="alert">{{ copy.errors.storage }}</p>
    <template v-else>
      <AccountAuth @registered="recoveryCode = $event" />
      <div v-if="addingAccount && account.signedIn" class="account__back"><UIButton variant="quiet" @click="addingAccount = false">{{ copy.confirm.cancel }}</UIButton></div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted } from 'vue'
import UIButton from '../../shared/ui/UIButton.vue'
import { useAccountStrings } from '../../i18n/account'
import { account, addingAccount, recoveryCode, refreshAccount } from '../../services/account/api'
import AccountActivity from './AccountActivity.vue'
import AccountAuth from './AccountAuth.vue'
import AccountDevices from './AccountDevices.vue'
import AccountProfile from './AccountProfile.vue'
import AccountRecovery from './AccountRecovery.vue'
import AccountSync from './AccountSync.vue'
import './account.scss'
import './activity.scss'

const copy = useAccountStrings()
onMounted(refreshAccount)
onBeforeUnmount(() => { addingAccount.value = false })
</script>
