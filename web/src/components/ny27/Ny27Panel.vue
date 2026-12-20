<template>
  <section class="panel studio-workspace studio-ny27" :aria-label="copy.title">
    <Ny27OrdersWorkbench :paused="settingsOpen" @access-settings="$emit('access-settings')"
      @apps="$emit('apps')" @find="find" />
    <MusicResults v-if="query && !settingsOpen" :initial="preferred" :query="query" :order="order" @close="query = ''" />
  </section>
</template>
<script setup lang="ts">
import { ref, shallowRef } from 'vue'
import type { Ny27Order } from './ny27OrdersApi'
import Ny27OrdersWorkbench from './Ny27OrdersWorkbench.vue'
import MusicResults from './MusicResults.vue'
import { preferred, useMusicCopy } from './music'
import './Ny27Panel.scss'
defineProps<{ settingsOpen: boolean }>()
defineEmits<{ 'access-settings': []; apps: [] }>()
const copy = useMusicCopy()
const query = ref('')
const order = shallowRef<Ny27Order>()
function find(value: string, row?: Ny27Order) {
  order.value = row
  query.value = value.trim()
}
</script>
