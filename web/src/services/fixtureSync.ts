import type { Fixture } from './types'

// The fixture a follower repeats ("syncWith": "universe:address"), as a label
// for the cover over its controls; null when it runs on its own.
export function syncLeader(patch: readonly Fixture[] | undefined, fixture: Fixture | undefined): string | null {
  const lead = fixture?.syncWith
  if (!lead || !patch) return null
  const leader = patch.find(f => f !== fixture && f.universe + ':' + f.address === lead && f.profile === fixture.profile)
  const [universe = '?', address = '?'] = lead.split(':')
  return (leader?.name || leader?.profile || fixture.profile) + ' · ' + universe + '.' + address.padStart(3, '0')
}
