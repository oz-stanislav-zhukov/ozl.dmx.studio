<template>
  <Ny27KeyRow
    v-if="api" :title="copy.keyLabel" :status="status" :tone="tone" :placeholder="copy.keyPlaceholder"
    :saved="report?.saved === true" :available="report?.available === true" :busy="!!working"
    :removable="report?.code === 'session-error'" :inspect="inspect"
    @save="key => run('save', () => api!.save(key))" @clear="run('clear', () => api!.clear())"
  >
    <a
      class="ui-button ui-button--quiet" :href="ny27AdminUrl" target="_blank" rel="noopener noreferrer"
      :aria-label="copy.open" v-tippy="{ content: copy.open, theme: 'ozl' }"
    ><UIIcon name="box-arrow-up-right" :size="13" /></a>
  </Ny27KeyRow>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import UIIcon from '../../shared/ui/UIIcon.vue'
import Ny27KeyRow from './Ny27KeyRow.vue'
import { ny27AdminUrl } from './ny27'
import { getNy27AdminControl, useNy27AdminSettingsCopy, type AdminKeyReport } from './ny27AdminSettings'
import { inspectAdminKeyInput } from './ny27AdminKeyInput'

const api = getNy27AdminControl()
const copy = useNy27AdminSettingsCopy()
const working = ref<'save' | 'clear' | null>(null)
const report = ref<AdminKeyReport>()
let mounted = true

const status = computed(() => {
  const text = copy.value
  if (working.value) return working.value === 'save' ? text.saving : text.clearing
  const value = report.value
  if (!value) return text.loading
  if (value.code === 'idle') return !value.available ? text['storage-unavailable'] : value.saved ? text.saved : text.idle
  return text[value.code] ?? text['protocol-error']
})
const tone = computed(() => {
  const value = report.value
  if (!value || working.value || value.code === 'removed' || value.code === 'busy') return 'off'
  if (value.code === 'idle') return !value.available ? 'warn' : value.saved ? 'ok' : 'off'
  return value.code === 'signed-in' ? 'ok' : 'warn'
})

function inspect(raw: string) {
  const result = inspectAdminKeyInput(raw)
  if (result.state === 'valid') return { key: result.key }
  return result.state === 'empty' ? {} : { error: copy.value.input[result.state] }
}
async function run(kind: 'save' | 'clear' | null, call: () => Promise<AdminKeyReport>) {
  if (working.value) return
  working.value = kind
  try {
    const next = await call()
    if (mounted) report.value = next
  } catch {
    if (mounted) report.value = { code: 'session-error', saved: report.value?.saved ?? false, available: report.value?.available ?? true }
  } finally {
    if (mounted) working.value = null
  }
}
onMounted(() => { if (api) void run(null, () => api.get()) })
onBeforeUnmount(() => { mounted = false })
</script>
