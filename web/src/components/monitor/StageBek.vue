<template>
  <span class="stage-bek" aria-hidden="true">
    <canvas ref="canvas" class="stage-bek__scene" />
    <span class="stage-bek__address">{{ address }}</span>
  </span>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { bekScene, type BekLevels } from './bekScene'

// The BEKBOES moving head in 3D, moving and glowing with the sent values.
const props = defineProps<{ levels: BekLevels | null; address: string }>()
const canvas = ref<HTMLCanvasElement>()
let scene: ReturnType<typeof bekScene> | null = null
let seen: IntersectionObserver | null = null

watch(() => props.levels, levels => scene?.set(levels))

onMounted(() => {
  if (!canvas.value) return
  try { scene = bekScene(canvas.value) } catch { return } // no WebGL: the plan stays flat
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
.stage-bek {
  position: relative;
  display: block;
  width: 96px;
  height: 120px;

  &__scene {
    position: absolute;
    left: 50%;
    top: 46%;
    width: 300px;
    height: 300px;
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
