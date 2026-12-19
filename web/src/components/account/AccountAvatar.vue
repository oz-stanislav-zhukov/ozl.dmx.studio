<template>
  <span class="account-avatar" :style="{ width: `${size}px`, height: `${size}px`, fontSize: `${size * .42}px` }" aria-hidden="true">
    <img v-if="src" :src="src" alt="">
    <template v-else>{{ [...label][0]?.toUpperCase() ?? '' }}</template>
  </span>
</template>

<script setup lang="ts">
withDefaults(defineProps<{ src?: string; label: string; size?: number }>(), { src: '', size: 24 })
</script>

<style scoped lang="scss">
.account-avatar {
  display: inline-grid;
  place-items: center;
  flex: none;
  border-radius: 50%;
  overflow: hidden;
  background: color-mix(in srgb, var(--color-accent) 26%, var(--color-block));
  color: var(--color-text-strong);
  font-weight: 650;
  line-height: 1;
  img { width: 100%; height: 100%; object-fit: cover; }
}
</style>
