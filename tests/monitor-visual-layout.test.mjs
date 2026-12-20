import assert from 'node:assert/strict'
import test from 'node:test'
import {
  decodeStageViewBook, pointsForStageView, stagePatchEpoch, stagePointOverrides, stageViewScope,
  withStageView, withStageViewPositions,
} from '../web/src/components/monitor/stageViewLayout.ts'

const revision = 'a'.repeat(32)
const route = { host: 'desk-a.fixture.invalid', user: 'engine', sshPort: 2200, remotePort: 17834 }
const state = { connected: true, active: route, config: { ...route, host: 'unapplied.fixture.invalid' } }
const fixture = { universe: 1, address: 16, profile: 'DMX head' }
const applied = { x: .68, y: .62 }
const position = { x: .35, y: .23 }
const item = { fixture, applied, position }
const mockFixture = (override = {}) => ({
  ...fixture, index: 4, name: 'Head', labels: ['dimmer', 'movement'], end: 17, position: applied, ...override,
})

test('layout scope requires a connected active SSH route and validated helper nonce', async () => {
  const key = await stageViewScope(state, revision)
  assert.match(key, /^[a-f0-9]{64}$/)
  assert.equal(await stageViewScope({ ...state, config: {} }, revision.toUpperCase()), key)
  for (const active of [{ ...route, host: 'desk-b.fixture.invalid' }, { ...route, user: 'root' },
    { ...route, sshPort: 22 }, { ...route, remotePort: 18834 }]) {
    assert.notEqual(await stageViewScope({ ...state, active }, revision), key)
  }
  assert.notEqual(await stageViewScope(state, 'b'.repeat(32)), key)
  for (const bad of [{ ...state, active: null }, { ...state, connected: false },
    { ...state, active: { ...route, host: 'https://wrong.invalid' } }, { ...state, active: { ...route, remotePort: '17834' } }]) {
    assert.equal(await stageViewScope(bad, revision), null)
  }
  assert.equal(await stageViewScope(state, 'not a helper revision'), null)
  assert.equal(stagePatchEpoch(null), null)
})

test('local stored view round-trips separately for two active controllers and resets only one', async () => {
  const [a, b] = await Promise.all([stageViewScope(state, revision),
    stageViewScope({ ...state, active: { ...route, host: 'desk-b.fixture.invalid' } }, revision)])
  const pointB = { ...item, position: { x: 1, y: 0 } }
  const written = withStageView(withStageView([], a, [item]), b, [pointB])
  const raw = JSON.stringify(written)
  assert(!raw.includes(route.host))
  const book = decodeStageViewBook(raw)
  assert.deepEqual(pointsForStageView(book, a), [item])
  assert.deepEqual(pointsForStageView(book, b), [pointB])
  const resetA = withStageView(book, a, [])
  assert.deepEqual(pointsForStageView(resetA, a), [])
  assert.deepEqual(pointsForStageView(resetA, b), [pointB])
})

test('only exact unique fixture and original applied XY can receive a visual override', () => {
  const other = mockFixture({ index: 1, address: 1 })
  const input = [other, mockFixture()]
  const unchanged = JSON.stringify(input)
  const projected = withStageViewPositions(input, [item])
  assert.notEqual(projected, input)
  assert.equal(projected[0], other)
  assert.deepEqual(projected[1], { ...input[1], position })
  assert.equal(JSON.stringify(input), unchanged)
  for (const altered of [{ profile: 'Replacement' }, { universe: 2 }, { address: 17 }, { position: { x: .67, y: .62 } }, { position: null }]) {
    const fixtures = [other, mockFixture(altered)]
    assert.equal(withStageViewPositions(fixtures, [item]), fixtures)
  }
  const collision = [mockFixture(), mockFixture({ index: 11 })]
  assert.equal(withStageViewPositions(collision, [item]), collision)
})

test('stored values are bounded, exact numbers and only validated local fields survive', () => {
  const scope = 'c'.repeat(64)
  for (const raw of [null, '[', 'a'.repeat(480001), '{"scope":"not an array"}']) assert.deepEqual(decodeStageViewBook(raw), [])
  const book = decodeStageViewBook(JSON.stringify([
    { scope: 'route-or-provider-secret', points: [item] },
    { scope, points: [
      { ...item, position: { x: '-12', y: 0 } },
      { ...item, fixture: { ...fixture, address: 1000 } },
      { ...item, position: { x: 0, y: 1.1 } },
      { ...item, phantom: 90 },
    ] },
  ]))
  assert.deepEqual(pointsForStageView(book, scope), [item])
  assert.equal(pointsForStageView(book, 'route-or-provider-secret').length, 0)
  let bounded = []
  for (let n = 0; n < 17; n++) bounded = withStageView(bounded, n.toString(16).padStart(64, '0'), [item])
  assert.equal(bounded.length, 12)
})

test('dragging back to applied position removes only the view override; malformed positions are refused', () => {
  const another = { ...item, fixture: { ...fixture, address: 1 } }
  assert.deepEqual(stagePointOverrides([item, another], fixture, applied, { x: 0, y: 1 }),
    [{ ...item, position: { x: 0, y: 1 } }, another])
  assert.deepEqual(stagePointOverrides([item, another], fixture, applied, applied), [another])
  assert.equal(stagePointOverrides([item], fixture, applied, { x: Infinity, y: .1 }), null)
})
