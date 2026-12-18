import { onBeforeUnmount, onMounted, shallowRef, watch } from 'vue'
import {
  sameStageFixture, sameStagePoint, type StageFixtureIdentity, type StagePoint,
} from '../../services/fixturePositionWire'
import { gripOffset, leftPointerThreshold, nudgeStagePoint, stagePointForPointer } from './stagePositionLogic'
import type { MonitorFixture } from './monitorData'
import type { StageViewMove } from './stageViewLayout'

type StageProps = {
  fixtures: readonly MonitorFixture[]
  editRevision: string | null
}
type Gesture = {
  id: number
  plot: HTMLElement
  fixture: MonitorFixture
  snapshot: StageFixtureIdentity
  from: StagePoint
  revision: string
  origin: StagePoint
  grip: StagePoint
  touch: boolean
  moved: boolean
}

export function useMonitorStageDrag(props: StageProps, select: (index: number) => void, commit: (move: StageViewMove) => void) {
  const preview = shallowRef<{ fixture: MonitorFixture; position: StagePoint } | null>(null)
  let active: Gesture | null = null
  let queued: StagePoint | null = null
  let frame = 0
  let skipClick: { index: number; expires: number } | null = null

  function bounds(node: HTMLElement) {
    if (!node.isConnected || !node.clientWidth || !node.clientHeight) return null
    const rect = node.getBoundingClientRect()
    return { left: rect.left, top: rect.top, width: node.clientWidth, height: node.clientHeight }
  }

  function sameApplied(gesture: Gesture) {
    if (props.editRevision !== gesture.revision) return false
    const current = props.fixtures.filter(item => sameStageFixture(item, gesture.snapshot))
    return current.length === 1 && sameStagePoint(current[0]?.position, gesture.from)
  }

  function begin(event: PointerEvent, fixture: MonitorFixture) {
    const from = fixture.position, revision = props.editRevision
    if (!revision || !from || active || !event.isPrimary || event.button !== 0) return
    const button = event.currentTarget as HTMLButtonElement
    const plot = button.parentElement
    const rect = plot?.classList.contains('monitor-stage__plot') && bounds(plot)
    if (!plot || !rect) return
    const cursor = { x: event.clientX, y: event.clientY }
    const snapshot = { universe: fixture.universe, address: fixture.address, profile: fixture.profile }
    skipClick = null
    active = {
      id: event.pointerId, plot, fixture, snapshot, from, revision,
      origin: cursor, grip: gripOffset(rect, from, cursor), touch: event.pointerType === 'touch', moved: false,
    }
  }

  function advance(event: PointerEvent) {
    const gesture = active
    if (!gesture || gesture.id !== event.pointerId) return
    if (!sameApplied(gesture) || (event.type === 'pointermove' && !gesture.touch && !(event.buttons & 1))) {
      cancel()
      return
    }
    const point = { x: event.clientX, y: event.clientY }
    if (!gesture.moved) {
      if (!leftPointerThreshold(gesture.origin, point, gesture.touch)) return
      gesture.moved = true
      select(gesture.fixture.index)
      // Let an ordinary click hit its button. A drag owns the stable plot,
      // not the pin whose selected group/content can rerender underneath it.
      try { gesture.plot.setPointerCapture(gesture.id) } catch { /* window listeners retain the in-window gesture */ }
    }
    const rect = bounds(gesture.plot)
    if (!rect) { cancel(); return }
    queued = stagePointForPointer(rect, gesture.grip, point)
    if (!frame) frame = requestAnimationFrame(() => {
      frame = 0
      if (active === gesture && queued) preview.value = { fixture: gesture.fixture, position: queued }
    })
  }

  function reset(gesture: Gesture) {
    active = null
    cancelAnimationFrame(frame)
    frame = 0
    queued = null
    preview.value = null
    if (gesture.moved) skipClick = { index: gesture.fixture.index, expires: performance.now() + 800 }
    if (gesture.plot.hasPointerCapture(gesture.id)) {
      try { gesture.plot.releasePointerCapture(gesture.id) } catch { /* already detached */ }
    }
  }

  function release(event: PointerEvent) {
    const gesture = active
    if (!gesture || gesture.id !== event.pointerId) return
    advance(event)
    if (active !== gesture) return
    const to = queued
    reset(gesture)
    if (gesture.moved && to && sameApplied(gesture) && !sameStagePoint(to, gesture.from)) {
      commit({ fixture: gesture.snapshot, revision: gesture.revision, from: gesture.from, position: to })
    }
  }

  function cancel(event?: PointerEvent) {
    if (active && (!event || active.id === event.pointerId)) reset(active)
  }

  function lostCapture(event: PointerEvent) {
    // Touch starts with implicit capture on its marker; transferring that
    // capture to the plot emits an unrelated lost event from the marker.
    if (active && event.target === active.plot) cancel(event)
  }

  function click(event: MouseEvent, next: number, fixture: MonitorFixture) {
    if (event.detail > 0 && skipClick?.index === fixture.index && skipClick.expires > performance.now()) {
      skipClick = null
      return
    }
    skipClick = null
    select(next)
  }

  function key(event: KeyboardEvent, fixture: MonitorFixture) {
    if (active && event.key === 'Escape') { event.preventDefault(); cancel(); return }
    const revision = props.editRevision, from = fixture.position
    if (active || !revision || !from || event.ctrlKey || event.altKey ||
        event.metaKey || event.isComposing) return
    const to = nudgeStagePoint(from, event.key, event.shiftKey)
    if (!to) return
    event.preventDefault()
    if (event.repeat || sameStagePoint(from, to)) return
    const target = { universe: fixture.universe, address: fixture.address, profile: fixture.profile }
    select(fixture.index)
    commit({ fixture: target, revision, from, position: to })
  }

  watch(() => [props.editRevision, props.fixtures], () => {
    if (active && !sameApplied(active)) cancel()
  })
  const onBlur = () => cancel()
  const onVisibility = () => { if (document.hidden) cancel() }
  const onExit = (event: PointerEvent) => {
    if (active && !event.relatedTarget && !active.plot.hasPointerCapture(event.pointerId)) cancel(event)
  }
  onMounted(() => {
    window.addEventListener('blur', onBlur)
    document.addEventListener('visibilitychange', onVisibility)
    document.documentElement.addEventListener('pointerleave', onExit)
    // Work even when a browser dispatches a move to a different node before
    // applying its pending pointer capture override.
    window.addEventListener('pointermove', advance, true)
    window.addEventListener('pointerup', release, true)
    window.addEventListener('pointercancel', cancel, true)
  })
  onBeforeUnmount(() => {
    cancel()
    window.removeEventListener('blur', onBlur)
    document.removeEventListener('visibilitychange', onVisibility)
    document.documentElement.removeEventListener('pointerleave', onExit)
    window.removeEventListener('pointermove', advance, true)
    window.removeEventListener('pointerup', release, true)
    window.removeEventListener('pointercancel', cancel, true)
  })
  return { preview, begin, lostCapture, click, key }
}
