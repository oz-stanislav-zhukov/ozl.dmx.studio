<template>
  <div class="settings-group__row">
    <div class="settings-group__text">
      <strong>{{ t('settings.waveCache') }}</strong>
      <span role="status">{{ size }}</span>
    </div>
    <UIButton :busy="busy" :disabled="busy || !state?.waves" @click="clear">{{ t('settings.waveCacheClear') }}</UIButton>
  </div>
</template>

<script setup lang="ts">
// Finished detailed waves kept on this PC (bridge GET/DELETE /api/wave-cache).
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import UIButton from '../../shared/ui/UIButton.vue'

const { t, locale } = useI18n()
const state = ref<{ waves: number; bytes: number } | null>(null)
const busy = ref(false)

async function call(method: 'GET' | 'DELETE') {
  const res = await fetch('/api/wave-cache', { method, credentials: 'same-origin', mode: 'same-origin', redirect: 'error', cache: 'no-store' })
  if (!res.ok) throw new Error(String(res.status))
  const raw = await res.json() as { waves?: unknown; bytes?: unknown }
  if (typeof raw.waves === 'number' && typeof raw.bytes === 'number') state.value = { waves: raw.waves, bytes: raw.bytes }
}

const size = computed(() => {
  if (!state.value) return t('settings.waveCacheDesc')
  const mb = new Intl.NumberFormat(locale.value, { maximumFractionDigits: 1 }).format(state.value.bytes / 1048576)
  return t('settings.waveCacheSize', { n: state.value.waves, mb })
})

async function clear() {
  busy.value = true
  try { await call('DELETE') } catch { /* the size stays as it was */ } finally { busy.value = false }
}

onMounted(() => { call('GET').catch(() => undefined) })
</script>
