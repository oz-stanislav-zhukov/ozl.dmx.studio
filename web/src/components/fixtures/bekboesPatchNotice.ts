import { isCanonicalBekboes } from '../../app/bekboes'
import type { HelperStatus, Profile, ShowConfig } from '../../services/types'

type Patch = Pick<ShowConfig, 'patch' | 'customProfiles'>
type Readback = Pick<HelperStatus, 'config' | 'profiles'>

const profileName = 'BEKBOES DW-8BLL 18CH'
const universe = 1
const address = 16
// Known operator-measured map, not a claim of automatic fixture detection.
// Keep this UI-only check independent of the editable catalog and safety logic.
const sources = [
  'pan', 'tilt', 'zero', 'zero', 'panelPan', 'panelTilt',
  'intensity', 'zero', 'red', 'green', 'blue', 'white',
  'laserRed1', 'laserRed2', 'laserGreen1', 'laserGreen2', 'yellowStrobe', 'zero',
]

function measuredMap(profile: Profile) {
  return profile.version === 1
    && profile.name === profileName
    && Array.isArray(profile.channels)
    && profile.channels.length === sources.length
    && sources.every((source, index) => {
      const channel = profile.channels[index]
      return channel?.source === source && channel.value === undefined
        && (channel.max === undefined ? 255 : channel.max) === (index === 0 ? 235 : 255)
    })
}

function bekboesFixtures(patch?: Patch['patch']) {
  return Array.isArray(patch) ? patch.filter(row => typeof row?.profile === 'string' && isCanonicalBekboes(row.profile)) : []
}

function exactPlacement(config: Patch, profiles: HelperStatus['profiles'] | undefined) {
  const rows = bekboesFixtures(config.patch)
  const row = rows[0]
  if (rows.length !== 1 || !row || row.profile !== profileName || row.universe !== universe || row.address !== address) {
    return false
  }
  const lastChannel = address + sources.length - 1
  return !config.patch.some(other => {
    if (other === row || other?.universe !== universe || other.address > lastChannel) return false
    const width = config.customProfiles?.[other.profile]?.channels?.length ?? profiles?.[other.profile]?.length ?? 1
    return other.address + width - 1 >= address
  })
}

export function bekboesPatchNotice(draft: Patch, status: Readback | null, connected: boolean): 'mismatch' | 'unknown' | null {
  if (!bekboesFixtures(draft.patch).length && !bekboesFixtures(status?.config?.patch).length) return null
  if (!exactPlacement(draft, status?.profiles)) return 'mismatch'

  const draftMap = draft.customProfiles?.[profileName]
  if (draftMap && !measuredMap(draftMap)) return 'mismatch'
  if (!connected || !Array.isArray(status?.config?.patch)) return 'unknown'
  if (!exactPlacement(status.config, status.profiles)) return 'mismatch'

  const appliedMap = status.config.customProfiles?.[profileName]
  const reportedSources = status.profiles?.[profileName]
  if (!appliedMap || !Array.isArray(reportedSources)) return 'unknown'
  if (!draftMap || !measuredMap(appliedMap) || reportedSources.length !== sources.length
    || !sources.every((source, index) => reportedSources[index] === source)) return 'mismatch'
  return null
}
