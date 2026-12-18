import assert from 'node:assert/strict'
import { test } from 'node:test'
import { editOutputDraft, fieldsForOutput, outputSummary } from '../web/src/components/outputs/outputsData.ts'

const ftdi = { protocol: 'ftdi', universe: 1, device: '/dev/ttyUSB0', future: { keep: true } }
const status = { running: true, config: { outputs: [ftdi] }, error: '' }

test('configured route and helper enabled are separate; never retain running when disconnected', () => {
  const fresh = outputSummary([ftdi], status, true, false)
  assert.equal(fresh.rows[0].state, 'configured')
  assert.equal(fresh.rows[0].endpoint, '/dev/ttyUSB0')
  assert.equal(fresh.rows[0].universe, 1)
  assert.equal(fresh.running, true)
  assert.equal(fresh.isDraft, false)

  const stale = outputSummary([ftdi], { ...status, error: 'old issue' }, false, false)
  assert.equal(stale.rows[0].state, 'lastKnown')
  assert.equal(stale.running, null)
  assert.equal(stale.error, '')
  const missing = outputSummary([], null, false, true)
  assert.equal(missing.initial, true)
  assert.equal(missing.appliedCount, null)
})

test('distinguishes new draft and error without inventing unsupported protocol or universe', () => {
  const edited = outputSummary([{ ...ftdi, universe: 2 }], { ...status, error: 'FTDI write failed' }, true, false)
  assert.equal(edited.appliedCount, 1)
  assert.equal(edited.isDraft, true)
  assert.equal(edited.rows[0].state, 'draft')
  assert.equal(edited.rows[0].universe, 2)
  assert.equal(edited.error, 'FTDI write failed')
  const invalid = outputSummary([{ protocol: 'future', universe: 0 }], status, true, false).rows[0]
  assert.equal(invalid.state, 'unknown')
  assert.equal(invalid.universe, null)
  assert.equal(invalid.editable, false)
  const newOrder = { device: ftdi.device, future: ftdi.future, protocol: ftdi.protocol, universe: ftdi.universe }
  assert.equal(outputSummary([newOrder], status, true, false).isDraft, false)
})

test('editing a route copies unknown fields, related rows and the original object untouched', () => {
  const old = [ftdi, { protocol: 'udmx', universe: 2, bus: 1, address: 9 }]
  const keyed = { ...fieldsForOutput(ftdi), device: '/dev/ttyUSB1' }
  const current = editOutputDraft(old, 0, keyed).routes
  assert.equal(current[0].device, '/dev/ttyUSB1')
  assert.equal(current[0].future.keep, true)
  assert.equal(current[1], old[1])
  assert.equal(old[0].device, '/dev/ttyUSB0')
  const changed = editOutputDraft(old, 0, { ...keyed, protocol: 'sacn', host: '192.168.1.20' }).routes
  assert.equal(changed[0].host, '192.168.1.20')
  assert(!Object.hasOwn(changed[0], 'device'))
  assert.deepEqual(changed[0].future, ftdi.future)
})

test('never creates duplicate USB devices, invalid endpoints or a ninth route', () => {
  const fields = fieldsForOutput(ftdi)
  assert.equal(editOutputDraft([ftdi], null, fields).error, 'duplicate')
  assert.equal(editOutputDraft([], null, { ...fields, protocol: 'artnet', host: '099.168.1.20' }).error, 'host')
  assert.equal(editOutputDraft([], null, { ...fields, protocol: 'ftdi', device: '/dev/ttyUSB/0' }).error, 'device')
  assert.equal(editOutputDraft([], null, { ...fields, protocol: 'ftdi', universe: 0 }).error, 'universe')
  const usb = { ...fields, protocol: 'udmx', bus: 3, address: 4 }
  assert.equal(editOutputDraft([{ protocol: 'udmx', universe: 9, bus: 3, address: 4 }], null, usb).error, 'duplicate')
  assert.equal(editOutputDraft([], null, { ...usb, address: 128 }).error, 'address')
  assert.equal(editOutputDraft(Array(8).fill(ftdi), null, fields).error, 'limit')
  assert.equal(editOutputDraft([ftdi], 1, fields).error, 'changed')
})
