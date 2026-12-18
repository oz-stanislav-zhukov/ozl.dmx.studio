import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from '../web/node_modules/vite/dist/node/index.js'

const vite = await createServer({
  root: fileURLToPath(new URL('../web/', import.meta.url)), configFile: false,
  server: { middlewareMode: true, watch: null }, appType: 'custom',
})
after(() => vite.close())
const { readFixtureManualStatus, readFixtureManualAck, fixtureManualError } =
  await vite.ssrLoadModule('/src/services/fixtureManualWire.ts')

const fixture = { universe: 1, address: 16, profile: 'BEKBOES DW-8BLL 18CH' }
const revision = 'fixture:1/rev-1'
const owner = 'a'.repeat(32), token = 'b'.repeat(32)
const row = {
  id: '1:16', fixture, mode: 'manual', remainingMs: 19000, leaseOwnerId: owner,
  values: { intensity: 31, pan: 127, yellowStrobe: 255 },
  ranges: { intensity: { min: 0, max: 120 }, pan: { min: 29, max: 210 }, yellowStrobe: { min: 0, max: 255 } },
  allowed: { capture: false, release: true, write: true, motion: true },
}
const state = { capabilities: { fixtureManual: 1 }, patchRevision: revision, config: { patch: [fixture] },
  fixtureManualV1: { fixtures: [row] }, running: true }

test('exact applied patch, safe integer ranges, per-window verified owner, and no secret from status', () => {
  const live = readFixtureManualStatus(state, true, (_, id) => id === owner)
  const f = live.snapshot.fixtures[0]
  assert.deepEqual(f.target, { patchRevision: revision, ...fixture })
  assert.equal(f.owner, 'manual-self')
  assert.deepEqual(f.fields, { intensity: { min: 0, max: 120, value: 31 }, pan: { min: 29, max: 210, value: 127 } })
  assert.equal(f.allowed.write, true)
  assert(!JSON.stringify(live).includes('leaseToken'))
  const other = readFixtureManualStatus(state, true).snapshot.fixtures[0]
  assert.equal(other.owner, 'manual-other'); assert.equal(other.allowed.release, false)
})

test('missing capability/revision, stale peer, stopped output, malformed lifetime, and bad ranges cannot authorize writes', () => {
  assert.equal(readFixtureManualStatus({ ...state, capabilities: {} }, true), null)
  assert.equal(readFixtureManualStatus({ ...state, patchRevision: ' x ' }, true), null)
  for (const [input, connected] of [[state, false], [{ ...state, running: false }, true]]) {
    const { allowed } = readFixtureManualStatus(input, connected, () => true).snapshot.fixtures[0]
    assert.equal(allowed.write, false); assert.equal(allowed.release, false)
  }
  const malformed = { ...row, remainingMs: 0, values: { ...row.values, intensity: 255 },
    allowed: { ...row.allowed, motion: false } }
  const invalid = readFixtureManualStatus({ ...state, fixtureManualV1: { fixtures: [malformed] } }, true, () => true).snapshot.fixtures[0]
  assert.equal(invalid.owner, 'manual-unknown'); assert.equal(invalid.allowed.write, false)
  assert.deepEqual(invalid.fields, {})
})

test('stale or forged target/profile and duplicate claims never match a current applied fixture', () => {
  const ghost = { ...row, id: '1:17', fixture: { ...fixture, address: 17 } }
  for (const input of [
    { ...state, fixtureManualV1: { fixtures: [ghost] } },
    { ...state, fixtureManualV1: { fixtures: [row, row] } },
    { ...state, config: { patch: [{ ...fixture, profile: 'different applied profile' }] } },
    { ...state, config: { patch: [fixture, { ...fixture, profile: 'ambiguous' }] } },
  ]) assert.deepEqual(readFixtureManualStatus(input, true, () => true).snapshot.fixtures, [])
})

test('validate action ACK scope, mode, own lease, and bounded lease tokens exactly', () => {
  const take = { action: 'fixture-manual', op: 'takeover', patchRevision: revision, fixture }
  const ack = { applied: true, patchRevision: revision, fixture, mode: 'manual', leaseOwnerId: owner, leaseToken: token, leaseMs: 20000 }
  assert.deepEqual(readFixtureManualAck(ack, take), { mode: 'manual', owner, token, leaseMs: 20000 })
  for (const change of [{ applied: false }, { fixture: { ...fixture, address: 1 } }, { patchRevision: 'other' },
    { leaseOwnerId: 'anonymous' }, { leaseMs: 25000 }, { leaseToken: token + '\n' }, { mode: 'music' }]) {
    assert.equal(readFixtureManualAck({ ...ack, ...change }, take), null)
  }
  const update = { ...take, op: 'update', leaseToken: token, values: {} }
  assert.equal(readFixtureManualAck(ack, update, 'c'.repeat(32)), null)
  assert.deepEqual(readFixtureManualAck(ack, update, owner), { mode: 'manual', owner, leaseMs: 20000 })
  assert.deepEqual(readFixtureManualAck({ ...ack, mode: 'music' }, { ...take, op: 'release' }), { mode: 'music' })
  assert.equal(fixtureManualError(new Error('HTTP 400: fixture patch changed; refresh the applied patch'), true), 'invalid')
  assert.equal(fixtureManualError(new Error('arbitrary response with ' + token), true), 'failed')
})
