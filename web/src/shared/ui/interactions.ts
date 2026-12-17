import type { ObjectDirective } from 'vue'

type Interaction = { refresh: () => void; dispose: () => void }
const controls = new WeakMap<HTMLElement, Interaction>()

// Own reduced-animation setting only (data-ui-motion="reduced" on <html>).
// System prefers-reduced-motion is intentionally NOT used anywhere.
function motionReduced(): boolean {
  return document.documentElement.dataset.uiMotion === 'reduced'
}

/** Local, event-driven feedback. Never captures pointers or changes native activation. */
function attach(element: HTMLElement): Interaction {
  const document = element.ownerDocument
  const window = document.defaultView!
  const fine = window.matchMedia('(hover: hover) and (pointer: fine)')
  const controller = new AbortController()
  const options = { signal: controller.signal }
  const layer = document.createElement('span')
  layer.className = 'ui-interaction__layer'
  layer.setAttribute('aria-hidden', 'true')
  const hover = document.createElement('span')
  hover.className = 'ui-interaction__hover'
  layer.append(hover)
  element.prepend(layer)
  element.classList.add('ui-interaction')
  const waves = new Map<HTMLElement, Animation>()
  let pressed: HTMLElement | null = null
  let pointer: { id: number; x: number; y: number } | null = null
  let key: string | null = null
  let lastRelease = -Infinity
  let pressController: AbortController | null = null
  let hovering = false

  const allowed = () => !element.matches(':disabled, [aria-disabled="true"]') && !element.closest('[inert]')
  // Material click is opt-in: enabled only when the appearance setting
  // writes data-ui-ripple="on" on <html> (ozldmx.appearance.materialClick).
  const rippleEnabled = () => document.documentElement.dataset.uiRipple === 'on'

  function remove(wave: HTMLElement) {
    waves.get(wave)?.cancel()
    waves.delete(wave)
    wave.remove()
  }

  function reset() {
    pressController?.abort()
    pressController = null
    hovering = false
    element.classList.remove('ui-interaction--hover')
    for (const wave of waves.keys()) remove(wave)
    pressed = null
    pointer = null
    key = null
  }

  function position(x: number, y: number) {
    const rect = element.getBoundingClientRect()
    const left = Math.max(0, Math.min(rect.width, x - rect.left))
    const top = Math.max(0, Math.min(rect.height, y - rect.top))
    const diameter = Math.hypot(Math.max(left, rect.width - left), Math.max(top, rect.height - top)) * 2
    return { left, top, diameter }
  }

  function moveHover(event: PointerEvent) {
    const { left, top, diameter } = position(event.clientX, event.clientY)
    hover.style.left = `${left}px`
    hover.style.top = `${top}px`
    hover.style.width = hover.style.height = `${diameter}px`
  }

  function release() {
    pressController?.abort()
    pressController = null
    pointer = null
    key = null
    const wave = pressed
    pressed = null
    if (!wave) return
    lastRelease = window.performance.now()
    const expansion = waves.get(wave)
    if (!expansion) return
    void expansion.finished.then(() => {
      if (waves.get(wave) !== expansion) return
      const transform = 'translate(-50%, -50%) scale(1)'
      const animation = wave.animate([{ transform, opacity: 1 }, { transform, opacity: 0 }], {
        duration: motionReduced() ? 80 : 200, easing: 'ease-out',
      })
      waves.set(wave, animation)
      expansion.cancel()
      animation.finished.then(() => remove(wave), () => {})
    }, () => {})
  }

  function deactivate() {
    hovering = false
    element.classList.remove('ui-interaction--hover')
    release()
  }

  function press(x: number, y: number) {
    if (!allowed() || !rippleEnabled()) return
    release()
    while (waves.size >= 3) remove(waves.keys().next().value!)
    const wave = document.createElement('span')
    wave.className = 'ui-interaction__wave'
    const { left, top, diameter } = position(x, y)
    wave.style.left = `${left}px`
    wave.style.top = `${top}px`
    wave.style.width = wave.style.height = `${diameter}px`
    layer.append(wave)
    pressed = wave
    const expanded = 'translate(-50%, -50%) scale(1)'
    const still = motionReduced()
    const animation = wave.animate([
      { transform: still ? expanded : 'translate(-50%, -50%) scale(0.05)', opacity: still ? 0 : 1 },
      { transform: expanded, opacity: 1 },
    ], { duration: still ? 80 : 320, easing: 'cubic-bezier(0.2, 0, 0, 1)', fill: 'forwards' })
    waves.set(wave, animation)
    animation.finished.catch(() => {})
    pressController = new AbortController()
    const activeOptions = { signal: pressController.signal }
    window.addEventListener('pointerup', releasePointer, activeOptions)
    window.addEventListener('pointercancel', releasePointer, activeOptions)
    window.addEventListener('pointermove', event => {
      if (pointer?.id === event.pointerId && event.pointerType !== 'mouse' && Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) > 10) release()
    }, { ...activeOptions, passive: true })
    window.addEventListener('blur', reset, activeOptions)
    document.addEventListener('visibilitychange', () => { if (document.hidden) reset() }, activeOptions)
  }

  element.addEventListener('pointerenter', event => {
    if (!allowed() || !fine.matches || event.pointerType !== 'mouse') return
    moveHover(event)
    hovering = true
    element.classList.add('ui-interaction--hover')
  }, options)
  element.addEventListener('pointerleave', () => { hovering = false; element.classList.remove('ui-interaction--hover') }, options)
  element.addEventListener('pointermove', event => {
    if (allowed() && fine.matches && event.pointerType === 'mouse') {
      moveHover(event)
      hovering = true
      element.classList.add('ui-interaction--hover')
    }
  }, options)
  element.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !event.isPrimary || !allowed() || !rippleEnabled()) return
    press(event.clientX, event.clientY)
    pointer = { id: event.pointerId, x: event.clientX, y: event.clientY }
  }, options)
  const releasePointer = (event: PointerEvent) => { if (pointer?.id === event.pointerId) release() }
  element.addEventListener('keydown', event => {
    if (event.repeat || !['Enter', ' '].includes(event.key) || !allowed() || !rippleEnabled()) return
    const rect = element.getBoundingClientRect()
    press(rect.left + rect.width / 2, rect.top + rect.height / 2)
    key = event.key
  }, options)
  element.addEventListener('keyup', event => { if (event.key === key) release() }, options)
  element.addEventListener('click', event => {
    if (event.detail !== 0 || pressed || window.performance.now() - lastRelease < 100 || !allowed()) return
    const rect = element.getBoundingClientRect()
    press(rect.left + rect.width / 2, rect.top + rect.height / 2)
    release()
  }, options)
  element.addEventListener('blur', deactivate, options)
  fine.addEventListener('change', reset, options)

  return {
    refresh() {
      element.classList.add('ui-interaction')
      if (!allowed()) deactivate()
      element.classList.toggle('ui-interaction--hover', hovering)
    },
    dispose() { controller.abort(); reset(); layer.remove(); element.classList.remove('ui-interaction') },
  }
}

export const vUIInteraction: ObjectDirective<HTMLElement> = {
  mounted(element) { if (!controls.has(element)) controls.set(element, attach(element)) },
  updated(element) { controls.get(element)?.refresh() },
  beforeUnmount(element) { controls.get(element)?.dispose(); controls.delete(element) },
}