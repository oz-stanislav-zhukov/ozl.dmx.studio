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
      v-tippy="{ content: item.label, theme: 'ozl ozl-rail', placement: 'right' }"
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
      v-tippy="{ content: t('menu.settings'), theme: 'ozl ozl-rail', placement: 'right' }"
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
import { useManualStrings } from '../i18n/manualFixtures'
import { ny27Copy, ny27Icon } from '../components/ny27/ny27'
import { lightLooksCopy } from '../i18n/lightLooks'
import './activity-rail.scss'

defineProps<{ active: string }>()
defineEmits<{ select: [id: string]; settings: [] }>()

const { t, locale } = useI18n()
const manualCopy = useManualStrings()

// Single section selector; Overview is the default entry.
const items = computed(() => [
  { id: 'engineos', label: t('panels.engineOs'), icon: 'vinyl' },
  { id: 'overview', label: t('panels.overview'), icon: 'speedometer2' },
  { id: 'console', label: t('panels.console'), icon: 'sliders' },
  { id: 'fixtures', label: t('panels.fixtures'), icon: 'lamp' },
  { id: 'looks', label: lightLooksCopy(locale.value).title, icon: 'stars' },
  { id: 'outputs', label: t('panels.outputs'), icon: 'share' },
  { id: 'audio', label: t('panels.audio'), icon: 'music-note-beamed' },
  { id: 'monitor', label: t('panels.monitor'), icon: 'display' },
  { id: 'manualfixtures', label: manualCopy.value.title, icon: 'hand-index-thumb' },
  { id: 'ny27', label: ny27Copy(locale.value).title, icon: ny27Icon },
])
</script>
