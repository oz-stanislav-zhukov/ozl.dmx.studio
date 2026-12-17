<script setup>
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';

// Port of engine/components/effects/ScrambleText.vue: 52ms ticks, one
// character revealed per tick, and the original symbol set.
const props = defineProps({
  text: { type: String, default: '' },
  paused: { type: Boolean, default: false },
  speedMs: { type: Number, default: 52 },
  step: { type: Number, default: 1 },
  charset: { type: String, default: '!#$%&*+?@/\\^_~<>{}[]()=|-' },
});
const renderedText = ref(props.text);
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
let frameId = 0;
let revealIndex = 0;
let lastTick = 0;
let characters = [];
let mounted = false;

function stop() {
  if (frameId) cancelAnimationFrame(frameId);
  frameId = 0;
}

function randomCharacter() {
  return props.charset[Math.floor(Math.random() * props.charset.length)] || '';
}

function tick(time) {
  if (!lastTick) lastTick = time;
  if (time - lastTick >= props.speedMs) {
    lastTick = time;
    for (let index = revealIndex; index < characters.length; index++) {
      if (Math.random() < .9) characters[index] = randomCharacter();
    }
    for (let count = 0; count < props.step && revealIndex < props.text.length; count++) {
      characters[revealIndex] = props.text[revealIndex];
      revealIndex++;
    }
    renderedText.value = characters.join('');
    if (revealIndex >= props.text.length) {
      stop();
      return;
    }
  }
  frameId = requestAnimationFrame(tick);
}

function start() {
  stop();
  if (!mounted || props.paused || document.hidden || reducedMotion.matches || !props.text) {
    renderedText.value = props.text;
    return;
  }
  characters = Array.from(props.text, randomCharacter);
  renderedText.value = characters.join('');
  revealIndex = 0;
  lastTick = 0;
  frameId = requestAnimationFrame(tick);
}

watch(() => [props.text, props.paused], start);
onMounted(() => {
  mounted = true;
  reducedMotion.addEventListener('change', start);
  document.addEventListener('visibilitychange', start);
  start();
});
onBeforeUnmount(() => {
  stop();
  reducedMotion.removeEventListener('change', start);
  document.removeEventListener('visibilitychange', start);
});
</script>

<template>
  <span class="ScrambleText" :aria-label="text">
    <span class="scramble-target" aria-hidden="true">{{ text }}</span>
    <span class="scramble-rendered" aria-hidden="true">{{ renderedText }}</span>
  </span>
</template>

<style scoped>
.ScrambleText {
  position: relative;
  display: inline-block;
  max-width: 100%;
}

.scramble-target {
  visibility: hidden;
}

.scramble-rendered {
  position: absolute;
  inset: 0;
  overflow: hidden;
}
</style>
