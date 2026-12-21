<template>
  <span class="stage-model" :class="'stage-model--' + kind" aria-hidden="true">
    <canvas ref="canvas" class="stage-model__scene" />
    <span class="stage-model__address">{{ address }}</span>
  </span>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { bekScene, type BekLevels } from './bekScene'
import { spiderScene, type SpiderMotion } from './spiderScene'
import { rgbStrobeScene } from './rgbStrobeScene'
import type { StrobeValues } from './monitorData'
import type { Stage } from './stageScene'

// A fixture in 3D on the stage plan, moving and glowing with the sent values.
// three.js is loaded with this file only, when a 3D fixture is on the plan.
const props = defineProps<
  | { kind: 'strobe'; levels: StrobeValues & { flipped: boolean }; address: string }
  | { kind: 'bek'; levels: BekLevels | null; address: string }
  | { kind: 'spider'; levels: SpiderMotion | null; address: string }
>()
const canvas = ref<HTMLCanvasElement>()
let scene: Stage<any> | null = null
let seen: IntersectionObserver | null = null

watch(() => props.levels, levels => scene?.set(levels))

onMounted(() => {
  if (!canvas.value) return
  try {
    if (props.kind === 'strobe') scene = rgbStrobeScene(canvas.value, Number(props.address))
    else scene = props.kind === 'bek' ? bekScene(canvas.value) : spiderScene(canvas.value)
  } catch { return } // no WebGL: the plan stays flat
  scene.set(props.levels)
  seen = new IntersectionObserver(([entry]) => scene?.play(!!entry?.isIntersecting))
  seen.observe(canvas.value)
})
onBeforeUnmount(() => {
  seen?.disconnect()
  scene?.dispose()
})
</script>

<style scoped lang="scss">
.stage-model {
  position: relative;
  display: block;
  width: 96px;
  height: 120px;

  &--strobe { width: 132px; height: 176px; }
  &--spider { width: 92px; height: 140px; }

  &__scene {
    position: absolute;
    left: 50%;
    top: 46%;
    width: 640px;
    height: 640px;
    mask-image: radial-gradient(circle closest-side, black 56%, transparent 99%);
    transform: translate(-50%, -50%);
    pointer-events: none;
  }

  &__address {
    position: absolute;
    left: 50%;
    bottom: 2px;
    transform: translateX(-50%);
    padding: 1px 6px;
    border-radius: 6px;
    background: rgb(8 9 12 / .7);
    color: #eef0f5;
    font-size: 11px;
    font-weight: 700;
  }
}
</style>
