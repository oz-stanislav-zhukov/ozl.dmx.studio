import type { Fixture, HelperStatus } from './types'

export type StagePoint = Readonly<{ x: number; y: number }>
export type StageFixtureIdentity = Readonly<Pick<Fixture, 'universe' | 'address' | 'profile'>>
export type FixturePositionCommand = Readonly<{
  action: 'fixture-position'
  patchRevision: string
  fixture: StageFixtureIdentity
  from: StagePoint
  position: StagePoint
}>
export type StageLayoutChange = Omit<FixturePositionCommand, 'action'>

function object(value: unknown) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

function validCoordinate(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1
}

export function finiteStagePoint(raw: unknown): StagePoint | null {
  const data = object(raw)
  const x = data?.x, y = data?.y
  return validCoordinate(x) && validCoordinate(y) ? { x, y } : null
}

export function sameStagePoint(a: StagePoint | null | undefined, b: StagePoint) {
  return !!a && a.x === b.x && a.y === b.y
}

export function sameStageFixture(a: StageFixtureIdentity, b: StageFixtureIdentity) {
  return a.universe === b.universe && a.address === b.address && a.profile === b.profile
}

export function fixtureLayoutRevision(status: HelperStatus | null): string | null {
  const revision = status?.patchRevision
  return status?.capabilities?.fixturePosition === 1 &&
    typeof revision === 'string' && /^[a-f0-9]{32}$/i.test(revision) ? revision : null
}

export function stageFixtureInPatch(status: HelperStatus | null, identity: StageFixtureIdentity) {
  const patch = status?.config?.patch
  if (!Array.isArray(patch)) return null
  const matches = patch.filter(fixture => fixture && sameStageFixture(fixture, identity))
  return matches.length === 1 ? finiteStagePoint(matches[0]) : null
}

export function confirmsFixturePosition(raw: unknown, sent: StageLayoutChange) {
  const reply = object(raw)
  const identity = object(reply?.fixture)
  const position = object(reply?.position)
  return !!reply && reply.applied === true && reply.patchRevision === sent.patchRevision &&
    !!identity && Object.keys(identity).length === 3 &&
    identity.universe === sent.fixture.universe && identity.address === sent.fixture.address &&
    identity.profile === sent.fixture.profile && !!position && Object.keys(position).length === 2 &&
    sameStagePoint(finiteStagePoint(position), sent.position)
}
