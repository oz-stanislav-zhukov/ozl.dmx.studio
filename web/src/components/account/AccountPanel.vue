<template>
  <div class="account">
    <AccountRecovery v-if="recoveryCode" :code="recoveryCode" @done="recoveryCode = ''" />
    <p v-else-if="!account" class="account__note" aria-busy="true">…</p>
    <template v-else-if="account.signedIn">
      <AccountProfile :key="account.login" />
      <AccountSync />
      <AccountActivity />
      <AccountDevices />
    </template>
    <p v-else-if="account.available === false" class="account__error" role="alert">{{ copy.errors.storage }}</p>
    <AccountAuth v-else @registered="recoveryCode = $event" />
  </div>
</template>

<script setup lang="ts">
import { onMounted } from 'vue'
import { useAccountStrings } from '../../i18n/account'
import { account, recoveryCode, refreshAccount } from '../../services/account/api'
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
</script>
