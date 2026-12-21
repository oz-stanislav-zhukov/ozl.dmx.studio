<template>
  <template v-if="api">
    <div v-for="key in keys" :key="key" class="settings-group__row ny27-row">
      <div class="settings-group__text">
        <strong>{{ copy[key] }}</strong>
        <span class="ny27-row__status" role="status" :data-tone="error ? 'error' : value ? 'ok' : 'muted'">{{ status }}</span>
      </div>
      <UISwitch
        :model-value="value ? !value[key] : false" :aria-label="copy[key]" :aria-busy="busy"
        :disabled="!value || busy"
        @update:model-value="on => change(key, !on)"
      />
    </div>
  </template>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import UISwitch from '../../shared/ui/UISwitch.vue'
import { getNy27OrdersControl, type Ny27Site } from './ny27OrdersApi'

// Site switches (owner's request 2026-12-21): hide the broadcast page with
// every mention of it, and close the orders. Saved on the site at once.
const { locale } = useI18n()
const text = {
  ru: { stream: 'Скрыть вкладку Эфир', orders: 'Выключить заказы', loading: 'Загрузка...', ok: 'На сайте', failed: 'Нужен ключ админки' },
  en: { stream: 'Hide the Broadcast tab', orders: 'Turn off orders', loading: 'Loading...', ok: 'On the site', failed: 'Admin key needed' },
}
const copy = computed(() => text[locale.value === 'en' ? 'en' : 'ru'])
const keys = ['stream', 'orders'] as const
const control = getNy27OrdersControl()
const api = control?.site && control.setSite ? control : null
const value = ref<Ny27Site | null>(null), busy = ref(false), error = ref(false)
const status = computed(() => error.value ? copy.value.failed : value.value ? copy.value.ok : copy.value.loading)

async function load() {
  const result = await api!.site!()
  if (result.ok) { value.value = result.value; error.value = false } else error.value = true
}
async function change(key: keyof Ny27Site, next: boolean) {
  if (!value.value || busy.value) return
  busy.value = true
  const result = await api!.setSite!({ ...value.value, [key]: next })
  busy.value = false
  if (result.ok) { value.value = result.value; error.value = false } else error.value = true
}
onMounted(() => { if (api) void load() })
</script>
