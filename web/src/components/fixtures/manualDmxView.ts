import type { HelperStatus } from '../../services/types'
import {
  isManualHeadAxis, isManualMotionParameter, isManualPanelParameter, manualLightParameters, manualPanelParameters, manualRange,
  type ManualFixtureState, type ManualLightParameter, type ManualMotionParameter, type ManualRange,
} from '../../services/manualControl'
import { DMX_SIZE, monitorFixtures, type MonitorFixture, type MonitorFrame } from '../monitor/monitorData'
import { isManualAudioField, type ManualAudioView } from '../../services/manualChannelAudio'

export interface ManualDmxFixture extends MonitorFixture {
  selection: string
  state?: ManualFixtureState
  safeMap: boolean
}

export type ManualDmxField = ManualLightParameter | ManualMotionParameter

export const isManualDmxAxis = isManualMotionParameter

export interface ManualDmxRow {
  address: number
  label: string
  actual: number | null
  field?: ManualDmxField
  range: ManualRange | null
  audio?: ManualAudioView
  writeBlocked?: boolean
  panelAxis?: 'panelPan' | 'panelTilt'
  internalMotor?: 'rotation' | 'smoothing'
  motorLabel?: 1 | 2
  deviceDrive?: boolean
  lock?: 'protected' | 'movement' | 'axis-range' | 'helper-motion' | 'device-mode' | 'authority' | 'legacy'
}

const light = (source: string): source is ManualLightParameter => manualLightParameters.some(item => item === source)
const movement = new Set(['pan', 'tilt', 'panFine', 'tiltFine', 'panelPan', 'panelTilt'])
const spider = 'LED Mini Spider 15CH Show'
const bekboes = 'BEKBOES DW-8BLL 18CH'
const spiderLayout = [
  'pan', 'tilt', 'intensity', 'zero', 'led1', 'led2', 'led3', 'led4', 'led5', 'led6', 'led7', 'led8', 'zero', 'zero', 'zero',
] as const
export function exactSpiderMotorLayout(profile: string, channels: readonly { source?: unknown }[] | undefined): boolean {
  return profile === spider && Array.isArray(channels) && channels.length === spiderLayout.length &&
    spiderLayout.every((source, offset) => channels[offset]?.source === source)
}

const bekboesLayout = [
  'pan', 'tilt', 'zero', 'zero', 'panelPan', 'panelTilt', 'intensity', 'zero', 'red', 'green', 'blue', 'white',
  'laserRed1', 'laserRed2', 'laserGreen1', 'laserGreen2', 'yellowStrobe', 'zero',
] as const

export function manualDmxFixtures(status: HelperStatus | null, states: readonly ManualFixtureState[]): ManualDmxFixture[] {
  const fixtures = monitorFixtures(status)
  const appliedEpoch = status?.patchRevision
  const keys = new Map<string, number>()
  for (const fixture of fixtures) {
    if (fixture.end === null) continue
    for (let address = fixture.address; address <= fixture.end; address++) {
      const key = fixture.universe + ':' + address
      keys.set(key, (keys.get(key) ?? 0) + 1)
    }
  }

  return fixtures.map(fixture => {
    let safeMap = fixture.end !== null
    for (let address = fixture.address; safeMap && address <= fixture.end!; address++) {
      if (keys.get(fixture.universe + ':' + address) !== 1) safeMap = false
    }
    const matching = safeMap && appliedEpoch ? states.filter(item =>
      item.target.patchRevision === appliedEpoch && item.target.universe === fixture.universe &&
      item.target.address === fixture.address && item.target.profile === fixture.profile) : []
    return {
      ...fixture,
      selection: JSON.stringify([fixture.index, fixture.universe, fixture.address, fixture.profile]),
      state: matching.length === 1 ? matching[0] : undefined,
      safeMap,
    }
  })
}

export function manualDmxRows(
  status: HelperStatus | null, fixture: ManualDmxFixture, frame: MonitorFrame, isolated: boolean,
): ManualDmxRow[] {
  const custom = status?.config?.customProfiles
  const candidate = custom && Object.hasOwn(custom, fixture.profile) ? custom[fixture.profile]?.channels : undefined
  const channels = fixture.safeMap && Array.isArray(candidate) && candidate.length === fixture.labels.length ? candidate : []
  const applied = status?.config?.patch?.[fixture.index]
  const state = fixture.state
  const target = state?.target
  const sameApplied = applied?.universe === fixture.universe && applied.address === fixture.address &&
    applied.profile === fixture.profile && target?.universe === fixture.universe && target.address === fixture.address &&
    target.profile === fixture.profile && target.patchRevision === status?.patchRevision
  // A name or raw byte alone grants nothing: compare the complete applied map.
  const motionAllowed = sameApplied && (state?.directHead === true || applied?.motionEnabled === true) &&
    state?.allowed.motion === true && state.transitioning !== true
  const verifiedBek = fixture.profile === bekboes && channels.length === bekboesLayout.length &&
    bekboesLayout.every((source, offset) => channels[offset]?.source === source)
  const verifiedSpider = exactSpiderMotorLayout(fixture.profile, channels)
  const axisOptIn = motionAllowed && (verifiedBek || verifiedSpider) && !!state?.devicePosition
  const panelOffered = motionAllowed && verifiedBek && state?.panelMotion === true
  const panelReady = !!state && panelOffered && frame.received === DMX_SIZE &&
    manualPanelParameters.every((field, index) => {
      const bound = manualRange(state, field)
      return !!bound && frame.values[fixture.address - 1 + 4 + index] === bound.value
    })
  const declared = new Map<string, number>()
  for (const channel of channels) {
    if (typeof channel?.source === 'string') declared.set(channel.source, (declared.get(channel.source) ?? 0) + 1)
  }
  return fixture.labels.map((fallback, offset) => {
    const address = fixture.address + offset
    const channel = channels[offset]
    const source = typeof channel?.source === 'string' ? channel.source : ''
    const actual = frame.values[address - 1] ?? null
    const label = (typeof channel?.label === 'string' ? channel.label.trim() : '') || fallback || source
    const panelAxis = panelOffered && (offset === 4 || offset === 5) && isManualPanelParameter(source)
    const axis = panelAxis || axisOptIn && offset < 2 && (source === 'pan' || source === 'tilt')
    const enabledField = (light(source) || axis && isManualDmxAxis(source)) && declared.get(source) === 1
      ? source : undefined
    const legacy = fixture.profile === spider && (source === 'intensity' || source.startsWith('led')) && !isolated
    const bounds = enabledField && !legacy && state ? manualRange(state, enabledField) : null
    const standardRange = axis && bounds &&
      ((panelAxis && !panelReady) || frame.received !== DMX_SIZE || actual !== bounds.value ||
        bounds.max > (source === 'pan' && verifiedBek ? 235 : 255))
      ? null : bounds
    const knownHead = (verifiedBek || verifiedSpider) && offset < 2 && (source === 'pan' || source === 'tilt')
    const device = axis && isManualHeadAxis(enabledField) ? state?.devicePosition : undefined
    const directRange = device && isManualHeadAxis(enabledField) ? device.ranges[enabledField] : undefined
    const directBounds = directRange && frame.received === DMX_SIZE && actual === directRange.value ? directRange : null
    const range = device ? directBounds : standardRange
    const writeBlocked = !!device && (!device.active || !device.ready || !directBounds)
    const motorLabel = verifiedSpider && knownHead ? (offset === 0 ? 1 : 2) : undefined
    const fixtureMode = (verifiedSpider && [3, 12, 13, 14].includes(offset)) || (verifiedBek && [7, 17].includes(offset))
    const lock = range ? undefined : legacy ? 'legacy'
      : fixtureMode ? 'device-mode'
      : knownHead ? device ? 'axis-range' : 'helper-motion'
      : movement.has(source) ? 'movement' : source && !light(source) ? 'protected' : 'authority'
    const audio = isManualAudioField(enabledField) ? state?.audio?.[enabledField] : undefined
    const confirmedPanel = verifiedBek && (offset === 4 || offset === 5) && isManualPanelParameter(source) ? source : undefined
    const internalMotor = verifiedBek && source === 'zero' && (offset === 2 || offset === 3)
      ? (offset === 2 ? 'rotation' : 'smoothing') as 'rotation' | 'smoothing' : undefined
    return { address, label, actual, panelAxis: confirmedPanel, internalMotor, field: enabledField, range, audio, lock, writeBlocked, motorLabel, deviceDrive: device?.active }
  })
}
