<template>
  <header class="workspace-heading">
    <div class="workspace-heading__icon"><UIIcon :name="icon" :size="19" /></div>
    <div class="workspace-heading__copy">
      <h1>{{ title }}</h1>
      <p>{{ subtitle }}</p>
    </div>
    <div v-if="pending || $slots.default" class="workspace-heading__status">
      <span v-if="pending" class="workspace-indicator" role="status">
        <UIIcon name="pencil" :size="12" />
        {{ t('status.dirty') }}
      </span>
      <slot />
    </div>
  </header>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import UIIcon from '../../shared/ui/UIIcon.vue'
import './workspace.scss'

defineProps<{ title: string; subtitle: string; icon: string; pending?: boolean }>()
const { t } = useI18n()
</script>
