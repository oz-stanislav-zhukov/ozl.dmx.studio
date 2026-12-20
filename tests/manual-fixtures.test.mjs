import assert from 'node:assert/strict'
import test from 'node:test'
import { createRequire } from 'node:module'
import {
  allowedManualOp, createFixtureManualControl, manualAddress, manualRange, manualTargetKey, manualUpdate,
} from '../web/src/services/manualControl.ts'

const { shallowRef } = createRequire(new URL('../web/package.json', import.meta.url))('vue')
const target = { patchRevision: 'loaded-patch-1', universe: 1, address: 16, profile: 'BEKBOES DW-8BLL 18CH' }
const allowed = { capture: true, write: true, release: true, motion: false }
const fields = {
  intensity: { min: 0, max: 255, value: 71 },
  white: { min: 0, max: 240, value: 120 },
  pan: { min: 0, max: 60535, value: 32768 },
}
const record = { target, fields, allowed, owner: 'manual-self' }
const available = { capability: 1, connected: true, running: true, fixtures: [record] }

test('applied target includes revision, duplicate identities fail closed', () => {
  const snapshot = shallowRef({ ...available, fixtures: [record, { ...record, owner: 'manual-other' }] })
  const control = createFixtureManualControl({ snapshot, execute() { throw Error('not called') } })
  assert.equal(manualAddress(target), 'U1/A016')
  assert.notEqual(manualTargetKey(target), manualTargetKey({ ...target, patchRevision: 'changed' }))
  assert.equal(control.fixtures.value.length, 0)
  snapshot.value = { ...available, capability: 0 }
  assert.equal(control.snapshot.value, null)
})

test('ownership, capability, connection and output interlocks are required', () => {
  assert.equal(allowedManualOp(available, record, 'release'), true)
  assert.equal(allowedManualOp(available, record, 'takeover'), false)
  assert.equal(allowedManualOp(available, { ...record, owner: 'music' }, 'takeover'), true)
  assert.equal(allowedManualOp(available, { ...record, owner: 'manual-other' }, 'release'), false)
  assert.equal(allowedManualOp(available, { ...record, owner: 'manual-other' }, 'update'), false)
  assert.equal(allowedManualOp({ ...available, connected: false }, record, 'update'), false)
  assert.equal(allowedManualOp({ ...available, running: false }, record, 'update'), false)
  assert.equal(allowedManualOp({ ...available, capability: 0 }, record, 'update'), false)
})

test('strict per-field ranges; no optic effects, raw channels, or motor bypass', () => {
  assert.equal(manualRange(record, 'pan'), null)
  assert.equal(manualRange({ ...record, allowed: { ...allowed, motion: true } }, 'pan').max, 60535)
  assert.equal(manualRange({ ...record, fields: { white: { min: 0, max: 999, value: 32 } } }, 'white'), null)
  assert.deepEqual(manualUpdate(record, { intensity: 99, white: 120 }), { intensity: 99 })
  for (const values of [{ pan: 200 }, { white: 251 }, { intensity: 2.1 }, { intensity: '3' }, { intensity: Infinity },
    { intensity: 55, yellowStrobe: 90 }, { laserRed1: 255 }, { smoke: 255 }, { 32: 255 }, { intensity: 71 }]) {
    assert.equal(manualUpdate(record, values), null)
  }
})

test('one pending transaction; rejection is safe, ownership is never optimistic', async () => {
  const snapshot = shallowRef({ ...available, fixtures: [{ ...record, owner: 'music' }] })
  const calls = []
  let resolve
  const execute = command => { calls.push(command); return new Promise(done => { resolve = done }) }
  const control = createFixtureManualControl({ snapshot, execute })
  assert.deepEqual(calls, [])
  const taking = control.run(target, 'takeover')
  assert.equal(control.pending.get(manualTargetKey(target)), 'takeover')
  assert.equal(control.fixtures.value[0].owner, 'music')
  assert.equal(await control.run(target, 'takeover'), false)
  assert.deepEqual(calls, [{ op: 'takeover', target }])
  resolve({ ok: false, error: 'conflict' })
  assert.equal(await taking, false)
  assert.equal(control.pending.size, 0)
  assert.equal(control.errors.get(manualTargetKey(target)), 'conflict')
  snapshot.value = { ...available, fixtures: [{ ...record, target: { ...target, patchRevision: 'modified' } }] }
  assert.equal(await control.run(target, 'release'), false)
  assert.equal(calls.length, 1)
})
