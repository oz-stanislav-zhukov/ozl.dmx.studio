<template>
  <section class="panel studio-workspace studio-ny27" :aria-label="copy.title">
    <WorkspaceHeader :title="copy.title" :subtitle="copy.subtitle" :icon="ny27Icon" />
    <Ny27OrdersWorkbench :paused="settingsOpen" @access-settings="$emit('access-settings')" />
    <NowPlayingControl />
    <NowPlayingControl history />
    <Ny27RequestsWorkbench />
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import WorkspaceHeader from '../overview/WorkspaceHeader.vue'
import Ny27OrdersWorkbench from './Ny27OrdersWorkbench.vue'
import Ny27RequestsWorkbench from '../ny27requests/Ny27RequestsWorkbench.vue'
import NowPlayingControl from './NowPlayingControl.vue'
import { ny27Copy, ny27Icon } from './ny27'
import './Ny27Panel.scss'

defineProps<{ settingsOpen: boolean }>()
defineEmits<{ 'access-settings': [] }>()

const { locale } = useI18n()
const copy = computed(() => ny27Copy(locale.value))
</script>
