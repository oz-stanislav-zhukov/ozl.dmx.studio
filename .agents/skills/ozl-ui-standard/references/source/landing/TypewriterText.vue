<script setup>
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';

const props = defineProps({
  text: { type: String, default: '' },
  paused: { type: Boolean, default: false },
  duration: { type: Number, default: 600 },
});
const characters = ref(Array.from(props.text));
const revealed = ref(characters.value.length);
const phase = ref('idle');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
let frameId = 0;
let startedAt = null;
let phaseDuration = 0;
let eraseFrom = 0;
let mounted = false;

function stop() {
  if (frameId) cancelAnimationFrame(frameId);
  frameId = 0;
}

function tick(time) {
  frameId = 0;
  if (startedAt === null) startedAt = time;
  const progress = Math.min(1, (time - startedAt) / phaseDuration);
  revealed.value = phase.value === 'erasing'
    ? Math.ceil(eraseFrom * (1 - progress))
    : Math.floor(characters.value.length * progress);
  if (progress < 1) {
    frameId = requestAnimationFrame(tick);
  } else if (phase.value === 'erasing') {
    type();
  } else {
    phase.value = 'idle';
  }
}

function type() {
  characters.value = Array.from(props.text);
  revealed.value = 0;
  phase.value = characters.value.length ? 'typing' : 'idle';
  startedAt = null;
  phaseDuration = Math.max(1, props.duration);
  if (characters.value.length) frameId = requestAnimationFrame(tick);
}

function start(erase = false) {
  stop();
  if (!mounted || props.paused || document.hidden || reducedMotion.matches) {
    characters.value = Array.from(props.text);
    revealed.value = characters.value.length;
    phase.value = 'idle';
    return;
  }
  if (erase && revealed.value) {
    phase.value = 'erasing';
    eraseFrom = revealed.value;
    startedAt = null;
    phaseDuration = Math.max(1, props.duration * .5 * eraseFrom / characters.value.length);
    frameId = requestAnimationFrame(tick);
  } else {
    type();
  }
}

function syncMotion() {
  start();
}

watch(() => [props.text, props.paused], ([text], [previousText]) => start(text !== previousText));
onMounted(() => {
  mounted = true;
  reducedMotion.addEventListener('change', syncMotion);
  document.addEventListener('visibilitychange', syncMotion);
  start();
});
onBeforeUnmount(() => {
  stop();
  reducedMotion.removeEventListener('change', syncMotion);
  document.removeEventListener('visibilitychange', syncMotion);
});
</script>

<template>
  <p class="legacy-type-text" :aria-label="text" :data-revealed="revealed" :data-length="characters.length" :data-phase="phase">
    <span aria-hidden="true"><span
      v-for="(character, index) in characters"
      :key="index"
      class="legacy-type-character"
      :class="{ 'is-unrevealed': index >= revealed, 'is-caret': index === revealed - 1 }"
    >{{ character }}</span></span>
  </p>
</template>
