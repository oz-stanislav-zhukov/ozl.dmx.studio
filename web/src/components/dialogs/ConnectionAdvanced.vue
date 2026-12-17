<template>
  <div class="conn-grid">
    <button
      type="button" class="conn-grid__advanced" :aria-expanded="open" aria-controls="conn-advanced"
      @click="open = !open"
    >
      <UIIcon
        name="chevron" :size="12"
        :class="['conn-grid__advanced-icon', { 'conn-grid__advanced-icon--open': open }]"
      />
      {{ t('connection.advanced') }}
    </button>
    <div v-show="open" id="conn-advanced" class="conn-grid__advanced-body">
      <div class="conn-grid__row">
        <label class="conn-grid__label" for="conn-local-port">{{ t('connection.localPort') }}</label>
        <UIInputNumber id="conn-local-port" v-model="model.localPort" :min="1" :max="65535" :disabled="disabled" />
        <span v-if="errors.localPort" class="conn-grid__field-error">{{ errors.localPort }}</span>
      </div>
      <div class="conn-grid__row">
        <label class="conn-grid__label" for="conn-remote-port">{{ t('connection.remotePort') }}</label>
        <UIInputNumber id="conn-remote-port" v-model="model.remotePort" :min="1" :max="65535" :disabled="disabled" />
        <span v-if="errors.remotePort" class="conn-grid__field-error">{{ errors.remotePort }}</span>
      </div>
      <div class="conn-grid__row">
        <label class="conn-grid__label" for="conn-console">{{ t('connection.consoleEnabled') }}</label>
        <UISwitch id="conn-console" v-model="model.consoleEnabled" :disabled="disabled" :tooltip="t('connection.consoleHint')" />
      </div>
      <template v-if="model.consoleEnabled">
        <div class="conn-grid__row">
          <label class="conn-grid__label" for="conn-local-console">{{ t('connection.localConsolePort') }}</label>
          <UIInputNumber id="conn-local-console" v-model="model.localConsolePort" :min="1" :max="65535" :disabled="disabled" />
          <span v-if="errors.localConsolePort" class="conn-grid__field-error">{{ errors.localConsolePort }}</span>
        </div>
        <div class="conn-grid__row">
          <label class="conn-grid__label" for="conn-remote-console">{{ t('connection.remoteConsolePort') }}</label>
          <UIInputNumber id="conn-remote-console" v-model="model.remoteConsolePort" :min="1" :max="65535" :disabled="disabled" />
          <span v-if="errors.remoteConsolePort" class="conn-grid__field-error">{{ errors.remoteConsolePort }}</span>
        </div>
      </template>
      <div class="conn-grid__row">
        <label class="conn-grid__label" for="conn-web-address">
          {{ t('connection.webAddress') }}
          <span class="conn-grid__info" v-tippy="{ content: t('connection.webAddressHint'), theme: 'ozl' }">
            <UIIcon name="info" :size="12" />
          </span>
        </label>
        <UIInput
          id="conn-web-address" v-model="model.webAddress" :disabled="disabled"
          :error-message="errors.webAddress" autocomplete="off"
        />
      </div>
      <div class="conn-grid__row">
        <label class="conn-grid__label" for="conn-timeout">{{ t('connection.connectTimeout') }}</label>
        <UIInputNumber id="conn-timeout" v-model="model.connectTimeoutSec" :min="1" :max="30" :disabled="disabled" />
        <span v-if="errors.connectTimeoutSec" class="conn-grid__field-error">{{ errors.connectTimeoutSec }}</span>
      </div>
      <div class="conn-grid__row">
        <label class="conn-grid__label" for="conn-keepalive">{{ t('connection.keepAliveSec') }}</label>
        <UIInputNumber id="conn-keepalive" v-model="model.keepAliveSec" :min="5" :max="120" :disabled="disabled" />
        <span v-if="errors.keepAliveSec" class="conn-grid__field-error">{{ errors.keepAliveSec }}</span>
      </div>
      <div class="conn-grid__row">
        <label class="conn-grid__label" for="conn-keepalive-count">{{ t('connection.keepAliveCount') }}</label>
        <UIInputNumber id="conn-keepalive-count" v-model="model.keepAliveCount" :min="1" :max="10" :disabled="disabled" />
        <span v-if="errors.keepAliveCount" class="conn-grid__field-error">{{ errors.keepAliveCount }}</span>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import UIIcon from '../../shared/ui/UIIcon.vue'
import UIInput from '../../shared/ui/UIInput.vue'
import UIInputNumber from '../../shared/ui/UIInputNumber.vue'
import UISwitch from '../../shared/ui/UISwitch.vue'
import type { ConnectionConfig } from '../../services/connection'

defineProps<{ errors: Record<string, string>; disabled?: boolean }>()

const model = defineModel<ConnectionConfig>({ required: true })
const { t } = useI18n()
const open = ref(false)
</script>