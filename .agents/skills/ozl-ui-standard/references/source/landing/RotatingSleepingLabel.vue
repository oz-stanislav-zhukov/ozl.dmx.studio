<template>
  <span class="rotating-sleeping-label">
    <span
      v-for="label in labels"
      :key="label"
      class="rotating-sleeping-label__measure"
      aria-hidden="true"
    >{{ label }}</span>
    <Transition name="slide-fade-slogan" mode="out-in">
      <span :key="currentLabel" class="rotating-sleeping-label__text">{{ currentLabel }}</span>
    </Transition>
  </span>
</template>

<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useSleepingLabelClock } from '@/composables/useSleepingLabelClock'

const { tm } = useI18n()
const phase = useSleepingLabelClock()
const labels = computed(() => {
  const values = tm('landing.hero.sleepingLabels')
  return Array.isArray(values) ? values : []
})
const currentLabel = computed(() => labels.value[phase.value % labels.value.length] ?? '')
</script>

<style scoped>
.rotating-sleeping-label {
  display: inline-grid;
  align-items: center;
  justify-items: center;
  overflow: hidden;
  vertical-align: bottom;
  white-space: nowrap;
}

.rotating-sleeping-label__measure,
.rotating-sleeping-label__text {
  grid-area: 1 / 1;
}

.rotating-sleeping-label__measure {
  visibility: hidden;
}

@media (prefers-reduced-motion: reduce) {
  .slide-fade-slogan-enter-active,
  .slide-fade-slogan-leave-active {
    transition: none;
    animation: none;
  }

  .slide-fade-slogan-enter-from,
  .slide-fade-slogan-leave-to {
    opacity: 1;
    transform: none;
  }
}
</style>
