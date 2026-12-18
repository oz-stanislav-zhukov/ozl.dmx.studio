import type { StagePoint } from '../../services/fixturePositionWire'

type Plot = { left: number; top: number; width: number; height: number }
type PointerPoint = Readonly<{ x: number; y: number }>

const canonical = (value: number) => Math.round(Math.min(1, Math.max(0, value)) * 10_000) / 10_000

export function gripOffset(plot: Plot, position: StagePoint, pointer: PointerPoint): PointerPoint {
  return { x: pointer.x - plot.left - position.x * plot.width, y: pointer.y - plot.top - position.y * plot.height }
}

export function stagePointForPointer(plot: Plot, grip: PointerPoint, pointer: PointerPoint): StagePoint | null {
  const x = (pointer.x - plot.left - grip.x) / plot.width
  const y = (pointer.y - plot.top - grip.y) / plot.height
  return plot.width > 0 && plot.height > 0 && Number.isFinite(x) && Number.isFinite(y) ? { x: canonical(x), y: canonical(y) } : null
}

export function leftPointerThreshold(start: PointerPoint, pointer: PointerPoint, touch: boolean) {
  return Math.hypot(pointer.x - start.x, pointer.y - start.y) >= (touch ? 7 : 4)
}

export function nudgeStagePoint(position: StagePoint, key: string, large: boolean): StagePoint | null {
  const amount = large ? 0.1 : 0.02
  switch (key) {
    case 'ArrowLeft': return { x: canonical(position.x - amount), y: position.y }
    case 'ArrowRight': return { x: canonical(position.x + amount), y: position.y }
    case 'ArrowUp': return { x: position.x, y: canonical(position.y - amount) }
    case 'ArrowDown': return { x: position.x, y: canonical(position.y + amount) }
    default: return null
  }
}
