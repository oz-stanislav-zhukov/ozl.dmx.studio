import { ref } from 'vue'
import { newId } from './binds/model'

// Named groups of fixtures (owner's request 2026-12-21). A bind step can aim
// at a group instead of one fixture; the group lives in the Studio only,
// next to the binds, and never goes into the patch or the helper.
export type FixtureGroup = { id: string; name: string; members: string[] } // members: fixture places

const STORE = 'ozldmx.fixture-groups'
const MAX_GROUPS = 32
const PREFIX = 'group:'

export const groupPlace = (id: string) => PREFIX + id
export const groupIdOf = (place: string) => place.startsWith(PREFIX) ? place.slice(PREFIX.length) : null
export const placeProfile = (place: string) => place.split(':').slice(2).join(':')

function read(): FixtureGroup[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(STORE) ?? '[]')
    if (!Array.isArray(raw)) return []
    return raw.slice(0, MAX_GROUPS).flatMap(item => {
      const g = item as Partial<FixtureGroup> | null
      if (!g || typeof g.id !== 'string' || !g.id || g.id.length > 64) return []
      const members = Array.isArray(g.members) ? g.members.filter(m => typeof m === 'string' && /^\d{1,5}:\d{1,3}:.{1,200}$/.test(m)) : []
      return [{ id: g.id, name: typeof g.name === 'string' ? g.name.slice(0, 40) : '', members: [...new Set(members)].slice(0, 64) }]
    })
  } catch { return [] }
}

export const fixtureGroups = ref<FixtureGroup[]>(read())

function save(next: FixtureGroup[]) {
  fixtureGroups.value = next
  try { localStorage.setItem(STORE, JSON.stringify(next)) } catch { /* lasts until restart */ }
}
window.addEventListener('storage', event => { if (event.key === STORE) fixtureGroups.value = read() })

export function addGroup(name: string, members: string[] = []): string | null {
  if (fixtureGroups.value.length >= MAX_GROUPS) return null
  const id = newId()
  save([...fixtureGroups.value, { id, name: name.slice(0, 40), members }])
  return id
}
export function updateGroup(id: string, patch: Partial<Omit<FixtureGroup, 'id'>>) {
  save(fixtureGroups.value.map(g => g.id === id ? { ...g, ...patch, name: (patch.name ?? g.name).slice(0, 40) } : g))
}
export function removeGroup(id: string) {
  save(fixtureGroups.value.filter(g => g.id !== id))
}
export function toggleMember(id: string, place: string) {
  const group = fixtureGroups.value.find(g => g.id === id)
  if (!group) return
  updateGroup(id, { members: group.members.includes(place) ? group.members.filter(m => m !== place) : [...group.members, place] })
}

// The fixtures one step reaches: itself, or the members of its group. Steps
// that name channels reach only members of the first member's profile, as
// channel numbers mean different things in different profiles.
export function stepPlaces(place: string, byChannel: boolean): string[] {
  const id = groupIdOf(place)
  if (id === null) return [place]
  const members = fixtureGroups.value.find(g => g.id === id)?.members ?? []
  if (!byChannel || !members.length) return members
  const lead = placeProfile(members[0]!)
  return members.filter(m => placeProfile(m) === lead)
}
