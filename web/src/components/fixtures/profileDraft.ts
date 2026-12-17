import type { useShowStore } from '../../stores/show'

// Selecting a catalog profile for an existing fixture must put the profile
// definition into the draft before Apply, so the helper receives the channel
// map together with the patch. Built-in profiles and profiles already present
// in the draft or on the helper are left untouched.
export function ensureProfileDefInDraft(show: ReturnType<typeof useShowStore>, name: string) {
  if (!name) return
  const known = show.status?.profiles ?? {}
  const custom = show.draft.customProfiles ?? {}
  if (Object.hasOwn(known, name) || Object.hasOwn(custom, name)) return
  const profile = show.catalog.find(p => p.name === name)
  if (!profile) return
  show.importProfile(profile)
}