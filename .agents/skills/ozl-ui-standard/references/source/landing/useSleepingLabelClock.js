import { onBeforeUnmount, onMounted, readonly, ref } from 'vue'

const phase = ref(0)
let timer = null
let subscribers = 0

export function useSleepingLabelClock() {
  let subscribed = false

  onMounted(() => {
    subscribed = true
    subscribers += 1
    if (timer !== null) return
    timer = setInterval(() => {
      phase.value = (phase.value + 1) % 2
    }, 4000)
  })

  onBeforeUnmount(() => {
    if (!subscribed) return
    subscribers -= 1
    if (subscribers > 0) return
    clearInterval(timer)
    timer = null
    phase.value = 0
  })

  return readonly(phase)
}
