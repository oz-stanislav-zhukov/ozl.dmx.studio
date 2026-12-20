import { onActivated, onBeforeUnmount, onDeactivated, shallowRef } from 'vue'

// A panel kept alive behind another tab must not redraw at the full rate.
// While it is hidden its readings change once a second, enough to notice a new
// track and load its picture and wave; on return it is live again at once.
const HIDDEN_MS = 1000

export function awakeStore<T extends object>(store: T): T {
  const held = shallowRef<Record<PropertyKey, unknown> | null>(null)
  let timer: ReturnType<typeof setInterval> | undefined
  // Getters of a store depend on time, so a copy is taken, not a reference.
  const hold = () => {
    held.value = Object.fromEntries(Object.keys(store).map(key => [key, store[key as keyof T]]))
  }
  const wake = () => { clearInterval(timer); held.value = null }
  onActivated(wake)
  onDeactivated(() => { hold(); clearInterval(timer); timer = setInterval(hold, HIDDEN_MS) })
  onBeforeUnmount(wake)
  return new Proxy(store, {
    get: (target, key) => held.value && key in held.value ? held.value[key] : Reflect.get(target, key),
  })
}
