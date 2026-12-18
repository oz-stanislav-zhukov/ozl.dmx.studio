import type { HelperStatus, ShowConfig } from './types'

export const legacyAudioFields = ['intensity', 'red', 'green', 'blue', 'white'] as const
export const manualAudioFields = [...legacyAudioFields, 'led1', 'led2', 'led3', 'led4', 'led5', 'led6', 'led7', 'led8'] as const
export const legacyAudioSources = ['level', 'bass', 'mid', 'high'] as const
export const manualAudioSources = [...legacyAudioSources, 'hit'] as const
export type ManualAudioField = typeof manualAudioFields[number]
export type ManualAudioSource = typeof manualAudioSources[number]
export type ManualSourceChoice = ManualAudioSource | 'manual'
export type ManualAudioPhase = 'stored' | 'waiting' | 'tracking'
export type ManualAudioView = { source: ManualAudioSource; phase: ManualAudioPhase }
export type ManualAudioFixture = { universe: number; address: number; profile: string }
export type ManualAudioBinding = { fixture: ManualAudioFixture; field: ManualAudioField; source: ManualAudioSource }

const bindingKey = 'manualChannelAudioBindings'
const record = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null
export const isManualAudioField = (v: unknown): v is ManualAudioField => manualAudioFields.some(field => field === v)
export const isManualAudioSource = (v: unknown): v is ManualAudioSource => manualAudioSources.some(source => source === v)
const keyed = (fixture: ManualAudioFixture, field: ManualAudioField) =>
  JSON.stringify([fixture.universe, fixture.address, fixture.profile, field])

export function canConfigureManualAudio(status: HelperStatus | null) {
  return status?.capabilities?.fixtureManual === 1 && record(status.fixtureManualV1)?.manualChannelAudio === 1
}

export function canCommitManualSource(status: HelperStatus | null) {
  return canConfigureManualAudio(status) && record(status?.fixtureManualV1)?.manualAudioSourceCommit === 1
}

export function readManualAudioView(raw: unknown): Partial<Record<ManualAudioField, ManualAudioView>> {
  const result: Partial<Record<ManualAudioField, ManualAudioView>> = {}
  const entries = record(raw)
  for (const field of manualAudioFields) {
    const row = record(entries?.[field])
    if (!row || !isManualAudioSource(row.source) ||
        (row.phase !== 'stored' && row.phase !== 'waiting' && row.phase !== 'tracking')) continue
    result[field] = { source: row.source, phase: row.phase }
  }
  return result
}

export function readManualAudioBindings(raw: unknown): ManualAudioBinding[] | null {
  if (raw == null) return []
  if (!Array.isArray(raw) || raw.length > 128) return null
  const found = new Set<string>()
  const parsed: ManualAudioBinding[] = []
  for (const entry of raw) {
    const binding = record(entry)
    const target = record(binding?.fixture)
    if (!binding || Object.keys(binding).length !== 3 || !target || Object.keys(target).length !== 3 ||
        !isManualAudioField(binding.field) || !isManualAudioSource(binding.source)) return null
    const { universe, address, profile } = target
    if (typeof universe !== 'number' || !Number.isInteger(universe) || universe < 1 || universe > 32768 ||
        typeof address !== 'number' || !Number.isInteger(address) || address < 1 || address > 512 ||
        typeof profile !== 'string' || !profile.trim() || profile.length > 200) return null
    const fixture = { universe, address, profile }
    const id = keyed(fixture, binding.field)
    if (found.has(id)) return null
    found.add(id)
    parsed.push({ fixture, field: binding.field, source: binding.source })
  }
  return parsed
}

export function draftManualAudioSource(config: ShowConfig | null, fixture: ManualAudioFixture, field: ManualAudioField) {
  const id = keyed(fixture, field)
  return readManualAudioBindings(config?.[bindingKey])?.find(item => keyed(item.fixture, item.field) === id)?.source ?? 'manual'
}

export function editManualAudioBinding(
  draft: ShowConfig, fixture: ManualAudioFixture, field: ManualAudioField, source: ManualSourceChoice,
) {
  const saved = readManualAudioBindings(draft[bindingKey])
  if (!saved || !isManualAudioField(field) || (source !== 'manual' && !isManualAudioSource(source))) return false
  const id = keyed(fixture, field)
  const previous = saved.findIndex(item => keyed(item.fixture, item.field) === id)
  if (previous >= 0 && saved[previous]?.source === source) return true
  if (source === 'manual') {
    if (previous < 0) return true
    saved.splice(previous, 1)
  } else {
    const entry = { fixture: { universe: fixture.universe, address: fixture.address, profile: fixture.profile }, field, source }
    if (previous < 0) {
      if (saved.length >= 128) return false
      saved.push(entry)
    } else saved[previous] = entry
  }
  draft[bindingKey] = saved
  return true
}

export function manualAudioConfigure(
  status: HelperStatus, command: Record<string, unknown>, draft: ShowConfig, baseline: ShowConfig,
): Record<string, unknown> {
  const body = record(command.config)
  if (command.action !== 'configure' || !body) return command
  const old = readManualAudioBindings(baseline[bindingKey])
  const requested = readManualAudioBindings(draft[bindingKey])
  if (!old || !requested) throw new Error('Invalid manual channel audio bindings')
  const config = { ...body }
  delete config[bindingKey]
  if (JSON.stringify(old) === JSON.stringify(requested)) return { ...command, config }
  if (!canConfigureManualAudio(status)) throw new Error('Update the controller before applying manual channel audio bindings')
  const applied = readManualAudioBindings(status.config[bindingKey])
  if (!applied) throw new Error('Wait for confirmed manual channel audio bindings')
  const byKey = (rows: ManualAudioBinding[]) => new Map(rows.map(row => [keyed(row.fixture, row.field), row]))
  const base = byKey(old), next = byKey(requested), current = byKey(applied)
  for (const key of new Set([...base.keys(), ...next.keys()])) {
    const before = base.get(key)?.source
    const desired = next.get(key)
    if (before === desired?.source) continue
    const actual = current.get(key)?.source
    if (actual !== before && actual !== desired?.source) {
      throw new Error('This audio binding changed in another control panel. Refresh the Show before applying.')
    }
    if (desired) current.set(key, desired)
    else current.delete(key)
  }
  if (current.size > 128) throw new Error('At most 128 manual audio bindings are allowed')
  config[bindingKey] = [...current.values()]
  return { ...command, config, manualChannelAudioBefore: applied }
}
