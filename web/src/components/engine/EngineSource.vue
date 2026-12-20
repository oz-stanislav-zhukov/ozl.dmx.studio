<template>
  <span v-if="source" v-tippy="{ content: label, theme: 'ozl' }" class="eos__deck-source" role="img" :aria-label="label">
    <svg v-if="source.icon === 'tidal'" width="15" height="10" viewBox="0 0 24 16" fill="currentColor" aria-hidden="true"><path d="M0 4l4-4 4 4-4 4zM8 4l4-4 4 4-4 4zM16 4l4-4 4 4-4 4zM8 12l4-4 4 4-4 4z" /></svg>
    <i v-else :class="'bi bi-' + source.icon" aria-hidden="true" />
  </span>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { deckSource } from '../../services/engineSource'

const props = defineProps<{ service?: string }>()
const { t } = useI18n()
const source = computed(() => deckSource(props.service))
const label = computed(() => source.value?.name ?? t('engine.sourceDrive'))
</script>

<style scoped>
.eos__deck-source { display: inline-flex; flex: none; align-items: center; color: #f1f2f5; font-size: 13px; line-height: 1; }
</style>
