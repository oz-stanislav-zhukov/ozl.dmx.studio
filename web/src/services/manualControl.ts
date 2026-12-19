import { computed, inject, readonly, shallowReactive, type InjectionKey, type Ref } from 'vue'
import { validPanelEdit, type PanelEdit, type PanelReport } from './reviewedPanel'
import type { ManualAudioField, ManualAudioView } from './manualChannelAudio'

// Client-side adapter contract, not the helper's wire format. The caller owns
// polling, lease tokens (memory only), renewal, release, and controller epochs.
export const manualLightParameters = [
  'intensity', 'red', 'green', 'blue', 'white',
  'led1', 'led2', 'led3', 'led4', 'led5', 'led6', 'led7', 'led8',
] as const
export type ManualLightParameter = typeof manualLightParameters[number]
export const manualPanelParameters = ['panelPan', 'panelTilt'] as const
export type ManualPanelParameter = typeof manualPanelParameters[number]
export type ManualHeadAxis = 'pan' | 'tilt'
export type ManualAxisStep = { from: number }
export type ManualMotionParameter = ManualHeadAxis | ManualPanelParameter
export const isManualHeadAxis = (field: string | undefined): field is ManualHeadAxis => field === 'pan' || field === 'tilt'
export const manualParameters = [...manualLightParameters, 'pan', 'tilt', ...manualPanelParameters] as const
export const isManualPanelParameter = (field: string | undefined): field is ManualPanelParameter =>
  field === 'panelPan' || field === 'panelTilt'
export const isManualMotionParameter = (field: string | undefined): field is ManualMotionParameter =>
  isManualHeadAxis(field) || isManualPanelParameter(field)
export type ManualParameter = typeof manualParameters[number]
export type ManualValues = Partial<Record<ManualParameter, number>>
export type ManualOperation = 'takeover' | 'update' | 'release' | 'auto'
export type ManualOwner = 'music' | 'manual-self' | 'manual-other' | 'manual-unknown'
export type ManualError = 'offline' | 'stopped' | 'busy' | 'conflict' | 'expired' | 'locked' | 'invalid' | 'failed'

export interface ManualTarget {
  patchRevision: string
  universe: number
  address: number
  profile: string
}

export interface ManualRange { min: number; max: number; value: number }

export interface ManualDevicePosition {
  capture: boolean
  active: boolean
  ready: boolean
  ranges: Partial<Record<ManualHeadAxis, ManualRange>>
}

export interface ManualFixtureState {
  target: ManualTarget
  owner: ManualOwner
  transitioning?: boolean
  channelCaps?: number[] // top byte of every channel; present when direct faders are supported
  channelsHeld?: number[]
  channelsAuto?: number[] // the show can drive these one by one inside Manual
  channelsFollow?: number[]
  forceable?: boolean // a lease this window does not hold can be taken back
  channelMix?: boolean // keys may play over Auto
  takeoverChannels?: boolean // Manual can start with the faders already set
  looks?: string[] // light looks that can be held on this fixture
  look?: string // the one held now, empty follows the music
  reviewedPanels?: PanelReport
  panelMotion?: boolean
  fields: Partial<Record<ManualParameter, ManualRange>>
  axisStepRanges?: Partial<Record<ManualHeadAxis, ManualRange>>
  devicePosition?: ManualDevicePosition
  directHead?: boolean
  autoHead?: { eligible: boolean; enabled: boolean }
  audio?: Partial<Record<ManualAudioField, ManualAudioView>>
  allowed: { capture: boolean; release: boolean; write: boolean; motion: boolean }
}

export interface ManualSnapshot {
  capability: 1
  isolatedLightBytes?: boolean
  connected: boolean
  running: boolean
  fixtures: readonly ManualFixtureState[]
}

export type ManualCommand =
  | { op: 'takeover'; target: ManualTarget }
  | { op: 'release' | 'auto'; target: ManualTarget }
  | { op: 'update'; target: ManualTarget; values: ManualValues; axisStep?: ManualAxisStep; panel?: PanelEdit }

export type ManualResult = { ok: true } | { ok: false; error: ManualError }

export interface ManualTransport {
  snapshot: Readonly<Ref<ManualSnapshot | null>>
  // Resolve success only after the new authoritative controller snapshot is
  // accepted. A pending UI action never changes ownership by itself.
  execute: (command: ManualCommand) => Promise<ManualResult>
}

export function manualTargetKey(target: ManualTarget): string {
  return JSON.stringify([target.patchRevision, target.universe, target.address, target.profile])
}

function validTarget(target: ManualTarget): boolean {
  return !!target && typeof target.patchRevision === 'string' && target.patchRevision.length > 0 &&
    target.patchRevision.length <= 160 && target.patchRevision.trim() === target.patchRevision &&
    !/[\u0000-\u001f\u007f]/.test(target.patchRevision) &&
    Number.isInteger(target.universe) && target.universe >= 1 && target.universe <= 32768 &&
    Number.isInteger(target.address) && target.address >= 1 && target.address <= 512 &&
    typeof target.profile === 'string' && target.profile.trim().length > 0 && target.profile.length <= 200
}

export function manualAddress(target: ManualTarget): string {
  return `U${target.universe}/A${String(target.address).padStart(3, '0')}`
}

const isParameter = (key: string): key is ManualParameter => manualParameters.some(field => field === key)

export function manualRange(fixture: ManualFixtureState, field: ManualParameter): ManualRange | null {
  if (isManualMotionParameter(field) && fixture.allowed.motion !== true) return null
  if (isManualHeadAxis(field) && fixture.directHead) {
    const span = fixture.devicePosition?.ranges[field]
    return fixture.devicePosition?.ready && span ? span : null
  }
  if (isManualPanelParameter(field)) {
    if (fixture.panelMotion !== true || fixture.transitioning === true ||
        fixture.target.profile !== 'BEKBOES DW-8BLL 18CH') return null
    for (const axis of manualPanelParameters) {
      const paired = fixture.fields[axis]
      const edge = axis === 'panelPan' ? 15 : 9
      if (!paired || ![paired.min, paired.max, paired.value].every(Number.isInteger) ||
          paired.min < 128 - edge || paired.max > 128 + edge || paired.min >= 128 || paired.max <= 128 ||
          paired.value < paired.min || paired.value > paired.max) return null
    }
  }
  const cap = isManualHeadAxis(field) ? 65535 : 255
  const range = fixture.fields[field]
  if (!range || ![range.min, range.max, range.value].every(Number.isInteger) ||
      range.min < 0 || range.max > cap || range.max <= range.min ||
      range.value < range.min || range.value > range.max) return null
  return range
}

export function manualAxisStepWindow(fixture: ManualFixtureState, axis: ManualHeadAxis): ManualRange | null {
  if (fixture.target.profile !== 'BEKBOES DW-8BLL 18CH' || fixture.owner !== 'manual-self' || fixture.transitioning ||
      !fixture.allowed.write || !fixture.allowed.motion) return null
  const normal = manualRange(fixture, axis)
  const short = fixture.axisStepRanges?.[axis]
  if (!normal || !short || ![short.min, short.max, short.value].every(Number.isInteger) ||
      short.value !== normal.value || short.value > 255 || short.max <= short.min ||
      short.min < Math.max(normal.min + 2, short.value - 4) ||
      short.max > Math.min(normal.max - 2, short.value + 4) ||
      short.value < short.min || short.value > short.max) return null
  return short
}

export function manualAxisStepRequest(fixture: ManualFixtureState, values: ManualValues): ManualAxisStep | null {
  const entries = Object.entries(values)
  const [axis, target] = entries[0] ?? []
  if (entries.length !== 1 || !isManualHeadAxis(axis) || !Number.isInteger(target)) return null
  const short = manualAxisStepWindow(fixture, axis)
  if (!short || target === undefined || target < short.min || target > short.max || target === short.value) return null
  return { from: short.value }
}

export function manualDeviceTarget(fixture: ManualFixtureState, values: ManualValues): { from: number } | null {
  const policy = fixture.devicePosition
  const entries = Object.entries(values)
  const [axis, value] = entries[0] ?? []
  if (entries.length !== 1 || !isManualHeadAxis(axis) || !Number.isInteger(value) ||
      !policy?.active || !policy.ready || fixture.owner !== 'manual-self' ||
      fixture.transitioning || !fixture.allowed.write || !fixture.allowed.motion) return null
  const span = policy.ranges[axis], ordinary = manualRange(fixture, axis)
  if (!span || !ordinary || span.value !== ordinary.value || value === undefined ||
      value === span.value || value < span.min || value > span.max) return null
  return { from: span.value }
}

export const manualTaken = (fixture: ManualFixtureState) => fixture.owner === 'manual-other' || fixture.owner === 'manual-unknown'

export function allowedManualOp(state: ManualSnapshot | null, fixture: ManualFixtureState, op: ManualOperation): boolean {
  if (state?.capability !== 1 || state.connected !== true || state.running !== true) return false
  if (op === 'auto') return fixture.autoHead?.eligible === true && fixture.transitioning !== true &&
    (fixture.owner === 'manual-self' || fixture.owner === 'music' && !fixture.autoHead.enabled)
  if (op === 'takeover' && manualTaken(fixture)) return fixture.forceable === true && fixture.transitioning !== true
  if (op === 'takeover') return fixture.owner === 'music' && fixture.transitioning !== true && fixture.allowed.capture === true &&
    (!fixture.devicePosition || fixture.devicePosition.capture || fixture.directHead === true)
  return fixture.owner === 'manual-self' && (op === 'update' ? fixture.allowed.write : fixture.allowed.release) === true
}

export function manualUpdate(fixture: ManualFixtureState, values: ManualValues | undefined): ManualValues | null {
  if (!values || !Object.keys(values).length) return null
  const out: ManualValues = {}
  for (const [key, value] of Object.entries(values)) {
    if (!isParameter(key)) return null
    const range = manualRange(fixture, key)
    if (typeof value !== 'number' || !range || !Number.isInteger(value) || value < range.min || value > range.max) return null
    if (value !== range.value) out[key] = value
  }
  return Object.keys(out).length ? out : null
}

const errors = ['offline', 'stopped', 'busy', 'conflict', 'expired', 'locked', 'invalid', 'failed'] as const
function knownError(error: unknown): ManualError {
  return errors.find(allowed => allowed === error) ?? 'failed'
}

export function createFixtureManualControl(transport: ManualTransport) {
  const pending = shallowReactive(new Map<string, ManualOperation>())
  const failures = shallowReactive(new Map<string, ManualError>())
  const snapshot = computed(() => transport.snapshot.value?.capability === 1 ? transport.snapshot.value : null)
  const fixtures = computed(() => {
    const unique = new Map<string, ManualFixtureState>()
    const ambiguous = new Set<string>()
    const applied = snapshot.value?.fixtures
    if (!Array.isArray(applied)) return []
    for (const fixture of applied) {
      if (!fixture || !validTarget(fixture.target) || !fixture.allowed || !fixture.fields ||
          !['music', 'manual-self', 'manual-other', 'manual-unknown'].includes(fixture.owner)) continue
      const id = manualTargetKey(fixture.target)
      if (ambiguous.has(id) || unique.has(id)) {
        unique.delete(id)
        ambiguous.add(id)
      } else {
        unique.set(id, fixture)
      }
    }
    return [...unique.values()]
  })

  function find(target: ManualTarget) {
    const key = manualTargetKey(target)
    return fixtures.value.find(fixture => manualTargetKey(fixture.target) === key)
  }

  async function run(target: ManualTarget, op: ManualOperation, values?: ManualValues, singleTarget = false, panel?: PanelEdit): Promise<boolean> {
    const key = manualTargetKey(target)
    const fixture = find(target)
    if (pending.has(key)) return false
    if (!fixture || !allowedManualOp(snapshot.value, fixture, op)) return false
    const changed = op === 'update' ? manualUpdate(fixture, values) : null
    if (panel && (op !== 'update' || values || singleTarget || !validPanelEdit(fixture.reviewedPanels, panel))) return false
    if (op === 'update' && !changed && !panel) return false
    const axisStep = singleTarget && changed ? manualAxisStepRequest(fixture, changed) : null
    if (singleTarget && !axisStep) return false
    const { patchRevision, universe, address, profile } = fixture.target
    const checked = { patchRevision, universe, address, profile }
    const command: ManualCommand = op === 'update'
      ? { op, target: checked, values: changed ?? {}, ...(axisStep ? { axisStep } : {}), ...(panel ? { panel } : {}) }
      : { op, target: checked }
    pending.set(key, op)
    failures.delete(key)
    try {
      const result = await transport.execute(command)
      if (!result.ok) failures.set(key, knownError(result.error))
      return result.ok
    } catch {
      failures.set(key, 'failed')
      return false
    } finally {
      pending.delete(key)
    }
  }

  return { snapshot, fixtures, pending: readonly(pending), errors: readonly(failures), run }
}

export type FixtureManualControl = ReturnType<typeof createFixtureManualControl>
export const fixtureManualKey: InjectionKey<FixtureManualControl> = Symbol('studio.fixtureManual')

export function useFixtureManualControl() {
  return inject(fixtureManualKey, null)
}
