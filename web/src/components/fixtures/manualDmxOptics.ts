import { appliedStudioAuto } from '../../services/studioAuto'
import type { HelperStatus, ShowConfig } from '../../services/types'
import type { ManualDmxFixture, ManualDmxRow } from './manualDmxView'

const profile = 'BEKBOES DW-8BLL 18CH'
const opticalSources = ['laserRed1', 'laserRed2', 'laserGreen1', 'laserGreen2', 'yellowStrobe'] as const
const firstOpticOffset = 12 // zero-based; optical bytes 13–17 of this exact profile
export type ManualDmxOptic = typeof opticalSources[number]
export type ManualDmxOpticState = 'protected' | 'mode-unknown' | 'auto-no-frame' | 'auto-off' | 'auto-conflict'
export type ManualDmxOpticalRows = Partial<Record<number, { source: ManualDmxOptic; state: ManualDmxOpticState }>>

// Presentation only: decorate already-protected bytes, never grant authority
// or turn draft options into evidence of an applied policy or a sent frame.
export function manualDmxOptics(
  status: HelperStatus | null,
  connected: boolean,
  fixture: ManualDmxFixture | undefined,
  rows: readonly ManualDmxRow[],
  draft: Pick<ShowConfig, 'studioAuto'> | null = null,
) {
  const byAddress: ManualDmxOpticalRows = {}
  const applied = fixture ? status?.config?.patch?.[fixture.index] : undefined
  const channels = status?.config?.customProfiles?.[profile]?.channels
  if (!fixture?.safeMap || fixture.profile !== profile || fixture.labels.length !== 18 ||
      applied?.profile !== profile || applied.universe !== fixture.universe || applied.address !== fixture.address ||
      !Array.isArray(channels) || channels.length !== 18) return { byAddress, pending: false }

  const reported = status?.profiles?.[profile]
  const layoutConfirmed = Array.isArray(reported) && reported.length === 18
    && opticalSources.every((source, index) => reported[firstOpticOffset + index] === source
      && channels[firstOpticOffset + index]?.source === source)
  const requested = draft?.studioAuto
  const configured = connected ? appliedStudioAuto(status) : null
  const effective = configured !== null && status?.studioAutoV1?.enabled === configured ? configured : null

  for (const [index, source] of opticalSources.entries()) {
    const offset = firstOpticOffset + index
    const address = fixture.address + offset
    const row = rows.find(candidate => candidate.address === address)
    if (channels[offset]?.source !== source || !row || row.lock !== 'protected' || row.range !== null || row.field) continue

    let state: ManualDmxOpticState = 'mode-unknown'
    if (layoutConfirmed && effective === false) state = 'protected'
    if (layoutConfirmed && effective === true) {
      state = row.actual === null ? 'auto-no-frame' : row.actual === 0 ? 'auto-off' : 'auto-conflict'
    }
    byAddress[address] = { source, state }
  }
  return {
    byAddress,
    pending: layoutConfirmed && effective !== null && Object.keys(byAddress).length > 0
      && typeof requested === 'boolean' && requested !== effective,
  }
}
