<template>
  <nav class="rail" :aria-label="t('menu.view')">
    <button
      v-for="item in items"
      :key="item.id"
      type="button"
      class="rail__btn"
      :class="{ 'rail__btn--active': active === item.id }"
      :aria-label="item.label"
      :aria-current="active === item.id ? 'page' : undefined"
      v-tippy="{ content: item.label, theme: 'ozl', placement: 'right' }"
      v-ui-interaction
      @click="$emit('select', item.id)"
    >
      <UIIcon :name="item.icon" :size="16" />
    </button>
    <span class="rail__spacer" />
    <button
      type="button"
      class="rail__btn"
      :aria-label="t('menu.settings')"
      v-tippy="{ content: t('menu.settings'), theme: 'ozl', placement: 'right' }"
      v-ui-interaction
      @click="$emit('settings')"
    >
      <UIIcon name="settings" :size="16" />
    </button>
  </nav>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import UIIcon from '../shared/ui/UIIcon.vue'
import { useAppearanceStore } from '../stores/appearance'

defineProps<{ active: string }>()
defineEmits<{ select: [id: string]; settings: [] }>()

const { t } = useI18n()
const appearance = useAppearanceStore()

// Single section selector; Overview is the default entry.
const items = computed(() => [
  ...(appearance.engineos ? [{ id: 'engineos', label: t('panels.engineOs'), icon: 'vinyl' }] : []),
  { id: 'overview', label: t('panels.overview'), icon: 'speedometer2' },
  { id: 'console', label: t('panels.console'), icon: 'sliders' },
  { id: 'fixtures', label: t('panels.fixtures'), icon: 'lamp' },
  { id: 'outputs', label: t('panels.outputs'), icon: 'share' },
  { id: 'audio', label: t('panels.audio'), icon: 'music-note-beamed' },
  { id: 'monitor', label: t('panels.monitor'), icon: 'display' },
])
</script>
