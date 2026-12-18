import type { Fixture, HelperStatus, ShowConfig } from './types'
import { sameStageFixture } from './fixturePositionWire.ts'

const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

export function layoutSupported(status: HelperStatus) {
  return status.capabilities?.fixturePosition === 1
}

export function editsFixturePatch(draft: ShowConfig, baseline: ShowConfig) {
  return !equal(draft.patch, baseline.patch)
}

function withoutPositions(patch: readonly Fixture[]) {
  return patch.map(({ x: _x, y: _y, ...rest }) => rest)
}

export function latestLayoutPatch(status: HelperStatus, draft: ShowConfig, baseline: ShowConfig) {
  const applied = status.config.patch
  if (!editsFixturePatch(draft, baseline)) return applied
  // Protect a dirty fixture editor from replaying an earlier address/profile
  // patch after another editor changed it. Only geometry is safely rebased.
  if (!equal(withoutPositions(applied), withoutPositions(baseline.patch))) {
    throw new Error('The applied fixture patch changed. Refresh or discard the older patch draft.')
  }
  return draft.patch.map(fixture => {
    const previous = baseline.patch.find(item => sameStageFixture(fixture, item))
    const current = applied.find(item => sameStageFixture(fixture, item))
    if (!previous || !current) return fixture
    const next = { ...fixture }
    for (const key of ['x', 'y'] as const) {
      if (fixture[key] !== previous[key]) continue
      if (Object.hasOwn(current, key)) next[key] = current[key]
      else delete next[key]
    }
    return next
  })
}

export function fixtureLayoutConfigure(
  status: HelperStatus, config: ShowConfig, draft: ShowConfig, baseline: ShowConfig,
): Record<string, unknown> {
  if (!layoutSupported(status)) return { action: 'configure', config }
  if (!editsFixturePatch(draft, baseline)) {
    // An unrelated Apply must never replay its local copy of the patch, even
    // when another window moves a point between our GET and this configure.
    const { patch: _patch, ...withoutPatch } = config
    return { action: 'configure', config: withoutPatch }
  }
  const revision = status.fixturePositionRevision
  if (typeof revision !== 'string' || !/^[a-f0-9]{32}\.[0-9a-z]{1,13}$/i.test(revision)) {
    throw new Error('Wait for a valid fixture layout revision before applying the patch.')
  }
  return { action: 'configure', config, fixturePositionRevision: revision }
}
