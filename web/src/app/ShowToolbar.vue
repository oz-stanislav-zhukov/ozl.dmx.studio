<template>
  <div class="show-toolbar" role="toolbar" :aria-label="t('toolbar.group')">
    <button
      type="button"
      class="ui-button ui-button--icon"
      v-ui-interaction
      :disabled="!show.connected || show.busy || !show.dirty"
      :aria-label="t('toolbar.apply')"
      v-tippy="tip('toolbar.apply')"
      @click="run(show.apply)"
    >
      <i class="bi bi-check2" aria-hidden="true"></i>
    </button>
    <button
      type="button"
      class="ui-button ui-button--icon"
      v-ui-interaction
      :disabled="!show.connected || show.busy"
      :aria-label="t('toolbar.start')"
      v-tippy="tip('toolbar.start')"
      @click="run(show.startOutput)"
    >
      <i class="bi bi-play-fill" aria-hidden="true"></i>
    </button>
    <button
      type="button"
      class="ui-button ui-button--icon ui-button--danger show-toolbar__blackout"
      v-ui-interaction
      :disabled="show.busy"
      :aria-label="t('toolbar.blackout')"
      v-tippy="tip('toolbar.blackout')"
      @click="run(show.blackout)"
    >
      <i class="bi bi-power" aria-hidden="true"></i>
    </button>
    <button
      type="button"
      class="ui-button ui-button--icon ui-button--quiet"
      v-ui-interaction
      :disabled="!show.dirty || show.busy"
      :aria-label="t('toolbar.revert')"
      v-tippy="tip('toolbar.revert')"
      @click="show.revert()"
    >
      <i class="bi bi-arrow-counterclockwise" aria-hidden="true"></i>
    </button>
  </div>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { useShowStore } from '../stores/show'

const { t } = useI18n()
const show = useShowStore()

function tip(key: string) {
  return { content: t(key), theme: 'ozl', placement: 'bottom' }
}

async function run(action: () => Promise<void>) {
  try { await action() } catch { /* Store presents the failure. */ }
}
</script>

<style scoped>
.show-toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 6px 10px;
  border-bottom: 1px solid var(--color-border);
  background: var(--color-chrome-bg);
}
.show-toolbar .bi { font-size: 14px; }
/* Blackout stays red in every theme, both idle and hover. */
.show-toolbar__blackout {
  color: var(--color-error-text);
  border-color: var(--color-error-border);
}
</style>