export const panelAxes = ['panelPan', 'panelTilt'] as const
export type PanelAxis = typeof panelAxes[number]
export type PanelMode = 'manual' | 'music'
export type PanelLane = { mode: PanelMode; min: number; max: number; value: number; ready: boolean }
export type PanelEdit = { axis: PanelAxis; mode: PanelMode; from: number; target?: number }
export type PanelReport = Partial<Record<PanelAxis, PanelLane>>

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}
function byte(n: unknown): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 255
}
export function readPanelReport(data: unknown): PanelReport {
  const raw = object(data)
  const report: PanelReport = {}
  for (const axis of panelAxes) {
    const r = object(raw?.[axis])
    if (!r || r.state !== 'verified' || (r.mode !== 'manual' && r.mode !== 'music') ||
        !byte(r.min) || !byte(r.max) || r.min >= r.max || !byte(r.value) ||
        r.value < r.min || r.value > r.max || typeof r.ready !== 'boolean') continue
    report[axis] = { mode: r.mode, min: r.min, max: r.max, value: r.value, ready: r.ready }
  }
  return report
}
export function validPanelEdit(report: PanelReport | undefined, edit: PanelEdit): boolean {
  if (!panelAxes.includes(edit.axis)) return false
  const lane = report?.[edit.axis]
  if (!lane?.ready || edit.from !== lane.value) return false
  if (edit.target === undefined) {
    return (edit.mode === 'manual' || edit.mode === 'music') && edit.mode !== lane.mode
  }
  return lane.mode === 'manual' && edit.mode === 'manual' && byte(edit.target) &&
    edit.target !== edit.from && edit.target >= lane.min && edit.target <= lane.max
}
