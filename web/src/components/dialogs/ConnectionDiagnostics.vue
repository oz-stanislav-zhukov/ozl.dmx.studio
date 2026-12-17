<template>
  <div class="conn__diag">
    <div class="conn__diag-head">
      <strong>{{ t('connection.diagnostics') }}</strong>
      <span class="conn__diag-time">{{ t('connection.checkedAt') }}: {{ formatTime(diagnostics.checkedAt) }}</span>
    </div>
    <ul class="conn__diag-list">
      <li v-for="key in checkOrder" :key="key" class="conn__diag-item">
        <template v-if="diagnostics.checks[key]">
          <UIIcon
            :name="iconName(diagnostics.checks[key])"
            :size="13"
            :class="iconClass(diagnostics.checks[key])"
          />
          <span class="conn__diag-name">{{ t(`connection.checks.${key}`) }}</span>
          <span v-if="diagnostics.checks[key].skipped" class="conn__diag-skipped">{{ t('connection.skipped') }}</span>
          <span class="conn__diag-details is-selectable">{{ diagnostics.checks[key].details }}</span>
          <span class="conn__diag-metrics">
            <span v-if="diagnostics.checks[key].latencyMs != null">
              {{ t('connection.latency') }}: {{ Math.round(diagnostics.checks[key].latencyMs!) }} {{ t('common.ms') }}
            </span>
            <span>{{ t('connection.checkDuration') }}: {{ Math.round(diagnostics.checks[key].durationMs) }} {{ t('common.ms') }}</span>
          </span>
        </template>
      </li>
    </ul>
  </div>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import UIIcon from '../../shared/ui/UIIcon.vue'
import type { Diagnostics } from '../../services/connection'

defineProps<{ diagnostics: Diagnostics }>()

const { t } = useI18n()
const checkOrder = ['dns', 'tailscale', 'ssh', 'helper'] as const
type Check = Diagnostics['checks'][string]

function formatTime(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleTimeString()
}

// durationMs is the CHECK duration; latencyMs (ping) is shown only when present.
function iconName(c: Check): string {
  if (c.skipped) return 'info'
  return c.ok ? 'check' : 'warning'
}

function iconClass(c: Check): string {
  if (c.skipped) return 'conn__diag-icon--skip'
  return c.ok ? 'conn__diag-icon--ok' : 'conn__diag-icon--fail'
}
</script>