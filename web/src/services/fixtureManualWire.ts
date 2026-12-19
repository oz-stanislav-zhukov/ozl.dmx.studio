import {
  isManualMotionParameter, isManualPanelParameter, manualParameters, manualTargetKey,
  type ManualFixtureState, type ManualSnapshot, type ManualError,
  type ManualTarget, type ManualCommand, type ManualValues, type ManualAxisStep,
} from './manualControl'
import { readPanelReport, type PanelEdit } from './reviewedPanel'
import { readManualAudioView } from './manualChannelAudio'

type UnknownRow = Record<string, unknown>
type Triplet = Omit<ManualTarget, 'patchRevision'>
export type FixtureManualWireCommand = {
  action: 'fixture-manual'
  op: ManualCommand['op'] | 'raw' | 'mix' | 'look'
  patchRevision: string
  fixture: Triplet
  leaseToken?: string
  values?: ManualValues
  channels?: Record<string, number | null | 'auto'>
  look?: string | null
  axisStep?: ManualAxisStep
  axisDrive?: 'fixture'
  force?: true
  deviceTarget?: { from: number }
  panelPosition?: PanelEdit
}

export interface FixtureManualAuthority {
  revision: string
  snapshot: ManualSnapshot
  owners: ReadonlyMap<string, string>
}

export function fixtureTriplet(target: ManualTarget): Triplet {
  return { universe: target.universe, address: target.address, profile: target.profile }
}
const object = (value: unknown): UnknownRow | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as UnknownRow : null
const integer = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
const secretID = (value: unknown): value is string =>
  typeof value === 'string' && value.length === 32 && /^[0-9a-f]{32}$/.test(value)
const revisionOK = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 160 &&
  value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value)

export function supportsManualDevicePosition(raw: unknown): boolean {
  const status = object(raw)
  return object(status?.capabilities)?.fixtureManual === 1 &&
    object(status?.fixtureManualV1)?.manualDevicePosition === 1
}

function triplet(raw: unknown): Triplet | null {
  const row = object(raw)
  if (!row || !integer(row.universe, 1, 32768) || !integer(row.address, 1, 512) ||
      typeof row.profile !== 'string' || !row.profile.trim() || row.profile.length > 200) return null
  return { universe: row.universe, address: row.address, profile: row.profile }
}

function addressKey(fixture: Triplet) { return fixture.universe + ':' + fixture.address }
function same(a: Triplet, b: Triplet) {
  return a.universe === b.universe && a.address === b.address && a.profile === b.profile
}

export function readFixtureManualStatus(raw: unknown, connected: boolean,
  owns: (key: string, owner: string) => boolean = () => false): FixtureManualAuthority | null {
  const status = object(raw)
  const capabilities = object(status?.capabilities)
  if (!status || capabilities?.fixtureManual !== 1 || !revisionOK(status.patchRevision) || typeof status.running !== 'boolean') return null
  const revision = status.patchRevision
  const patch = object(status.config)?.patch
  const report = object(status.fixtureManualV1)
  const records = report?.fixtures
  const isolatedLightBytes = report?.isolatedLightBytes === true
  const applied = new Map<string, Triplet | null>()
  if (Array.isArray(patch)) {
    for (const p of patch) {
      const f = triplet(p)
      if (f) {
        const id = addressKey(f)
        applied.set(id, applied.has(id) ? null : f)
      }
    }
  }
  const rows = new Map<string, ManualFixtureState | null>()
  const owners = new Map<string, string>()
  if (Array.isArray(records) && records.length <= 4096) {
    for (const entry of records) {
      const row = object(entry)
      const fixture = triplet(row?.fixture)
      if (!row || !fixture || (row.mode !== 'manual' && row.mode !== 'music') || row.id !== addressKey(fixture)) continue
      const id = addressKey(fixture)
      const matching = applied.get(id)
      if (!matching || !same(matching, fixture)) continue
      const target = { patchRevision: revision, ...fixture }
      const key = manualTargetKey(target)
      if (rows.has(id)) {
        rows.set(id, null)
        owners.delete(key)
        continue
      }
      const authority = object(row.allowed)
      const values = object(row.values)
      const ranges = object(row.ranges)
      if (!authority || !values || !ranges) continue
      const transitioning = row.transitioning === true
      const live = connected && status.running
      const ownerID = row.mode === 'manual' && secretID(row.leaseOwnerId) && integer(row.remainingMs, 1, 20000)
        ? row.leaseOwnerId : null
      if (ownerID) owners.set(key, ownerID)
      const ownedHere = !!ownerID && owns(key, ownerID)
      const panelMotion = report?.manualPanelMotion === 1 && fixture.profile === 'BEKBOES DW-8BLL 18CH'
      const directHead = report?.directHeadManual === 1 &&
        (fixture.profile === 'BEKBOES DW-8BLL 18CH' || fixture.profile === 'LED Mini Spider 15CH Show')
      const auto = directHead && report?.directHeadAuto === 1 ? object(row.autoHead) : null
      const fields: ManualFixtureState['fields'] = {}
      for (const field of manualParameters) {
        if (!isolatedLightBytes && field.startsWith('led')) continue
        if (isManualPanelParameter(field) && !panelMotion) continue
        if (isManualMotionParameter(field) && authority.motion !== true) continue
        const r = object(ranges[field])
        const value = values[field]
        // Even motor controls use coarse DMX bytes within helper-confirmed limits.
        if (r && integer(r.min, 0, 255) && integer(r.max, r.min, 255) && integer(value, r.min, r.max)) {
          fields[field] = { min: r.min, max: r.max, value }
        }
      }
      const axisStepRanges: ManualFixtureState['axisStepRanges'] = {}
      const stepData = object(row.axisStepRanges)
      if (live && ownedHere && report?.manualAxisSingleTarget === 1 && stepData && fixture.profile === 'BEKBOES DW-8BLL 18CH') {
        for (const axis of ['pan', 'tilt'] as const) {
          const r = object(stepData[axis])
          const value = fields[axis]?.value
          if (r && value !== undefined && integer(r.min, 0, value) && integer(r.max, value, 255)) {
            axisStepRanges[axis] = { min: r.min, max: r.max, value }
          }
        }
      }
      const reportedDevice = object(row.devicePosition)
      let devicePosition: ManualFixtureState['devicePosition']
      if (report?.manualDevicePosition === 1 && reportedDevice && authority.motion === true &&
          (fixture.profile === 'BEKBOES DW-8BLL 18CH' || fixture.profile === 'LED Mini Spider 15CH Show')) {
        const rawBounds = object(reportedDevice.ranges)
        const parsed: NonNullable<ManualFixtureState['devicePosition']>['ranges'] = {}
        for (const field of ['pan', 'tilt'] as const) {
          const normal = object(ranges[field]), bound = object(rawBounds?.[field])
          const ceiling = field === 'pan' && fixture.profile === 'BEKBOES DW-8BLL 18CH' ? 235 : 255
          const value = values[field]
          if (!normal || !bound || !integer(normal.min, 0, ceiling) || !integer(normal.max, normal.min, ceiling) ||
              !integer(value, 0, ceiling) || !integer(bound.min, normal.min + 2, normal.max - 2) ||
              !integer(bound.max, bound.min + 1, normal.max - 2) ||
              (!directHead && !fields[field])) continue
          parsed[field] = { min: bound.min, max: bound.max, value }
        }
        const active = live && ownedHere && reportedDevice.active === true && !transitioning
        devicePosition = {
          capture: live && reportedDevice.capture === true,
          active,
          ready: active && reportedDevice.ready === true && Object.keys(parsed).length > 0,
          ranges: parsed,
        }
      }
      rows.set(id, {
        channelCaps: report?.rawChannels === 1 && Array.isArray(row.channelCaps) && row.channelCaps.every(v => integer(v, 0, 255))
          ? row.channelCaps : undefined,
        channelsHeld: ownedHere && Array.isArray(row.channelsHeld) ? row.channelsHeld.filter(v => integer(v, 1, 512)) : undefined,
        forceable: live && report?.manualForce === 1,
        channelMix: report?.channelMix === 1,
        takeoverChannels: report?.takeoverChannels === 1,
        looks: report?.lookHold === 1 && Array.isArray(row.looks) ? row.looks.filter(v => typeof v === 'string') : undefined,
        look: report?.lookHold === 1 && typeof row.look === 'string' ? row.look : undefined,
        channelsAuto: report?.channelAuto === 1 && Array.isArray(row.channelsAuto) ? row.channelsAuto.filter(v => integer(v, 1, 512)) : undefined,
        channelsFollow: ownedHere && Array.isArray(row.channelsFollow) ? row.channelsFollow.filter(v => integer(v, 1, 512)) : undefined,
        target, fields, transitioning, panelMotion, devicePosition, directHead,
        autoHead: auto && live ? { eligible: auto.eligible === true, enabled: auto.enabled === true } : undefined,
        reviewedPanels: report?.reviewedPanelAxes === 1 && fixture.profile === 'BEKBOES DW-8BLL 18CH' &&
          authority.motion === true ? readPanelReport(row.panelAxes) : undefined,
        axisStepRanges: Object.keys(axisStepRanges).length ? axisStepRanges : undefined,
        audio: report?.manualChannelAudio === 1 ? readManualAudioView(row.audio) : undefined,
        owner: row.mode === 'music' ? 'music' : ownedHere ? 'manual-self' : ownerID ? 'manual-other' : 'manual-unknown',
        allowed: {
          capture: live && !transitioning && row.mode === 'music' && authority.capture === true,
          release: live && ownedHere && authority.release === true,
          write: live && ownedHere && authority.write === true,
          motion: authority.motion === true,
        },
      })
    }
  }
  return { revision, owners, snapshot: {
    capability: 1, isolatedLightBytes, running: status.running, connected,
    fixtures: [...rows.values()].filter((value): value is ManualFixtureState => value !== null),
  } }
}

export type FixtureManualAck = { mode: 'music' } | { mode: 'manual'; owner: string; token?: string; leaseMs: number }

export function readFixtureManualAck(raw: unknown, command: FixtureManualWireCommand, knownOwner?: string): FixtureManualAck | null {
  const ack = object(raw)
  const fixture = triplet(ack?.fixture)
  if (!ack || ack.applied !== true || ack.patchRevision !== command.patchRevision || !fixture || !same(command.fixture, fixture)) return null
  if (command.op === 'release' || command.op === 'auto' || command.op === 'mix') return ack.mode === 'music' ? { mode: 'music' } : null
  if (ack.mode !== 'manual' || !secretID(ack.leaseOwnerId) || !integer(ack.leaseMs, 1, 20000)) return null
  if (command.op === 'takeover') {
    if (!secretID(ack.leaseToken)) return null
    return { mode: 'manual', owner: ack.leaseOwnerId, token: ack.leaseToken, leaseMs: ack.leaseMs }
  }
  if (ack.leaseOwnerId !== knownOwner) return null
  return { mode: 'manual', owner: ack.leaseOwnerId, leaseMs: ack.leaseMs }
}

export function fixtureManualError(error: unknown, connected: boolean): ManualError {
  if (!connected) return 'offline'
  const message = error instanceof Error ? error.message.toLowerCase() : ''
  if (message.includes('fixture patch changed') || message.includes('outside its applied range')) return 'invalid'
  if (message.includes('already controlled') || message.includes('returning to its scene')) return 'conflict'
  if (message.includes('lease is missing') || message.includes('expired')) return 'expired'
  if (message.includes('unavailable') || message.includes('wait for a frame')) return 'locked'
  if (message.includes('stopped')) return 'stopped'
  return 'failed'
}
