<template>
  <!-- Covers the controls of a fixture that only repeats another one. -->
  <div class="sync-cover" role="note">
    <UIIcon name="link-45deg" :size="20" />
    <strong>{{ t('fixtures.syncedBy') }}</strong>
    <span>{{ leader }}</span>
  </div>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import UIIcon from '../../shared/ui/UIIcon.vue'
import './sync-cover.scss'

defineProps<{ leader: string }>()
const { t } = useI18n()
</script>
