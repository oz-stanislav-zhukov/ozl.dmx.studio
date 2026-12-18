import { finiteStagePoint, sameStageFixture, sameStagePoint, type StageFixtureIdentity, type StagePoint } from '../../services/fixturePositionWire.ts'
import type { MonitorFixture } from './monitorData'

export type StageViewMove = Readonly<{
  fixture: StageFixtureIdentity
  revision: string
  from: StagePoint
  position: StagePoint
}>

export type StageViewOverride = Readonly<{
  fixture: StageFixtureIdentity
  applied: StagePoint
  position: StagePoint
}>

type Layout = Readonly<{ scope: string; points: readonly StageViewOverride[] }>
export type StageViewBook = readonly Layout[]

export const stageViewStorageKey = 'ozldmx.stage-view.v1'
const maxScopes = 12
const maxPoints = 128
const maxStorage = 480_000
const scopePattern = /^[a-f0-9]{64}$/

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

function integer(value: unknown, low: number, high: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= low && value <= high
}

export function stagePatchEpoch(revision: unknown): string | null {
  // The helper generates 128-bit nonces on startup and after real patch
  // rewires. They remain stable across polling, Start and Blackout.
  return typeof revision === 'string' && /^[a-f0-9]{32}$/i.test(revision) ? revision.toLowerCase() : null
}

export async function stageViewScope(connection: unknown, revision: unknown): Promise<string | null> {
  const epoch = stagePatchEpoch(revision)
  const state = object(connection)
  const active = state?.connected === true ? object(state.active) : null
  if (!active || !epoch || !globalThis.crypto?.subtle) return null
  const { host, user, sshPort, remotePort } = active
  if (typeof host !== 'string' || !/^[a-z0-9.:-]{1,253}$/i.test(host) ||
      typeof user !== 'string' || !/^[a-z_][a-z0-9_.-]{0,63}$/i.test(user) ||
      !integer(sshPort, 1, 65535) || !integer(remotePort, 1, 65535)) return null
  // Only use the live route, never un-applied Connection Settings. Do not
  // place the SSH destination itself in the browser's local view records.
  const material = JSON.stringify(['stage-view-v1', host.toLowerCase(), user, sshPort, remotePort, epoch])
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(material))
  return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, '0')).join('')
}

function readOverride(value: unknown): StageViewOverride | null {
  const row = object(value), fixture = object(row?.fixture)
  const { universe, address, profile } = fixture ?? {}
  const applied = finiteStagePoint(row?.applied), position = finiteStagePoint(row?.position)
  if (!integer(universe, 1, 32768) || !integer(address, 1, 512) || typeof profile !== 'string' ||
      !profile.trim() || profile.length > 128 || /[\u0000-\u001f\u007f]/.test(profile) ||
      !applied || !position || sameStagePoint(applied, position)) return null
  return { fixture: { universe, address, profile }, applied, position }
}

export function decodeStageViewBook(raw: string | null): StageViewBook {
  if (!raw || raw.length > maxStorage) return []
  let decoded: unknown
  try { decoded = JSON.parse(raw) } catch { return [] }
  if (!Array.isArray(decoded)) return []
  const layouts: Layout[] = []
  for (const value of decoded.slice(0, maxScopes)) {
    const row = object(value)
    if (!row || typeof row.scope !== 'string' || !scopePattern.test(row.scope) ||
        !Array.isArray(row.points) || layouts.some(item => item.scope === row.scope)) continue
    const points = decodePoints(row.points)
    if (points.length) layouts.push({ scope: row.scope, points })
  }
  return layouts
}

function decodePoints(rows: readonly unknown[]): StageViewOverride[] {
  const points: StageViewOverride[] = []
  for (const value of rows.slice(0, maxPoints)) {
    const valid = readOverride(value)
    if (valid && !points.some(item => sameStageFixture(item.fixture, valid.fixture))) points.push(valid)
  }
  return points
}

export function pointsForStageView(book: StageViewBook, scope: string | null): readonly StageViewOverride[] {
  return scope ? book.find(entry => entry.scope === scope)?.points ?? [] : []
}

export function withStageView(book: StageViewBook, scope: string, points: readonly StageViewOverride[]): StageViewBook {
  if (!scopePattern.test(scope)) return book
  const others = book.filter(item => item.scope !== scope)
  const valid = decodePoints(points)
  return valid.length ? [{ scope, points: valid }, ...others].slice(0, maxScopes) : others
}

export function stagePointOverrides(
  points: readonly StageViewOverride[], fixture: StageFixtureIdentity, applied: StagePoint, position: StagePoint,
): readonly StageViewOverride[] | null {
  const others = points.filter(point => !sameStageFixture(point.fixture, fixture))
  if (sameStagePoint(applied, position)) return others
  const candidate = readOverride({ fixture, applied, position })
  return candidate ? [candidate, ...others].slice(0, maxPoints) : null
}

export function withStageViewPositions(fixtures: readonly MonitorFixture[], points: readonly StageViewOverride[]): readonly MonitorFixture[] {
  if (!points.length) return fixtures
  let changed = false
  const stage = fixtures.map(fixture => {
    const draw = points.find(point => sameStageFixture(point.fixture, fixture))
    if (!draw || !sameStagePoint(fixture.position, draw.applied) ||
        fixtures.filter(item => sameStageFixture(item, fixture)).length !== 1) return fixture
    changed = true
    // Only this display object is copied. The applied fixture, channel
    // monitor, config drafts, export and outputs never see this position.
    return { ...fixture, position: draw.position }
  })
  return changed ? stage : fixtures
}
