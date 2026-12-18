import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs/promises'
import { assignedCells, DMX_SIZE, EMPTY_FRAME, fixtureCoverage, fixturePins, formatAddress, monitorFixtures,
  monitorFrames, monitorUniverses, universeCells } from '../web/src/components/monitor/monitorData.ts'

const original = JSON.parse(await fs.readFile(new URL('./installed-060-status.json', import.meta.url), 'utf8'))

test('real helper snapshot maps the two applied fixtures to A001–015 and A016–033', () => {
  const fixtures = monitorFixtures(original)
  const frame = monitorFrames(original, true).get(1)
  assert.deepEqual(fixtures.map(f => [f.name, f.address, f.end]), [
    ['LED Mini Spider 15CH Show', 1, 15], ['BEKBOES DW-8BLL 18CH', 16, 33],
  ])
  assert.equal(frame.received, 512)
  assert.equal(assignedCells(fixtures[1], frame)[0].value, original.frames['1'][15])
  assert.equal(assignedCells(fixtures[0], frame)[0].label, original.profiles['LED Mini Spider 15CH Show'][0])
  assert.deepEqual(fixtureCoverage(fixtures[1], frame), { state: 'complete', read: 18, width: 18 })
  assert.deepEqual(fixtureCoverage(fixtures[1], EMPTY_FRAME), { state: 'none', read: 0, width: 18 })
  assert.equal(monitorFrames(original, false).size, 0)
})

const patch = [
  { profile: 'one', name: 'Spider', universe: 3, address: 64, x: 0, y: 1 },
  { profile: 'unknown map', universe: 3, address: 71 },
  { profile: 'bad edge', universe: 3, address: 512, x: 2, y: 0.2 },
  { profile: 'custom', universe: 6, address: 20, x: 0, y: 1 },
  { profile: 'invalid', universe: 0, address: 25 },
]
const status = { config: { patch, outputs: [{ universe: 10 }], customProfiles: { custom: { channels: [{ label: 'Amber' }] },
  one: { channels: [{ label: 'must not replace the helper profile' }] } } },
  profiles: { one: ['Red', 'Green', 'Blue'], 'bad edge': ['A', 'B'] },
  frames: { '3': [0, null, 99, 299, -1, 1.5, '32'], '6': [255], '21': [], '003': [255], '999999': [5] } }

test('universe choices reflect applied outputs, fixtures and canonical frames without default U1', () => {
  const fixtures = monitorFixtures(status)
  assert.deepEqual(monitorUniverses(status, fixtures), [3, 6, 10, 21])
  assert.deepEqual(monitorUniverses(null, []), [])
  assert.deepEqual(fixtures.map(f => [f.index, f.name, f.end]), [
    [0, 'Spider', 66], [1, 'unknown map', null], [2, 'bad edge', null], [3, 'custom', 20],
  ])
  assert.deepEqual(fixtures[0].labels, ['Red', 'Green', 'Blue'])
  assert.equal(fixtures[3].labels[0], 'Amber')
  assert.deepEqual(fixturePins(fixtures).map(pin => [pin.x, pin.y, pin.fixtures.map(f => f.index)]), [[0, 1, [0, 3]]])
})

test('zero is measured, missing and malformed slots do not become zero; partial coverage is counted', () => {
  const frames = monitorFrames(status, true)
  assert.equal(frames.get(3).received, 2)
  assert.deepEqual(frames.get(3).values.slice(0, 8), [0, null, 99, null, null, null, null, null])
  assert.equal(frames.get(3).values.length, DMX_SIZE)
  const data = Array(66).fill(null)
  data[63] = 0
  data[65] = 91
  const sample = monitorFrames({ frames: { '3': data } }, true).get(3)
  const fixtures = monitorFixtures(status)
  assert.deepEqual(fixtureCoverage(fixtures[0], sample), { state: 'partial', read: 2, width: 3 })
  assert.deepEqual(fixtureCoverage(fixtures[1], sample), { state: 'unmapped', read: 0, width: 0 })
  assert.deepEqual(assignedCells(fixtures[0], sample).map(c => [c.address, c.value]), [[64, 0], [65, null], [66, 91]])
})

test('one universe grid addresses all 512 bytes in order and keeps patch labels across the old page boundary', () => {
  const fixtures = monitorFixtures(status).filter(f => f.universe === 3)
  const frames = monitorFrames(status, true)
  const all = universeCells(fixtures, frames.get(3))
  assert.deepEqual(all.map(c => c.address), Array.from({ length: 512 }, (_, i) => i + 1))
  assert.equal(formatAddress(all[0].address), '001')
  assert.equal(formatAddress(all.at(-1).address), '512')
  assert.deepEqual(all.slice(62, 67).map(c => [c.assigned, c.label]), [
    [false, ''], [true, 'Red'], [true, 'Green'], [true, 'Blue'], [false, ''],
  ])
  const noFrame = universeCells(fixtures, EMPTY_FRAME)
  assert.equal(noFrame.length, DMX_SIZE)
  assert.ok(noFrame.every(cell => cell.value === null))
  assert.equal(noFrame[63].label, 'Red')
  assert.deepEqual(universeCells([], EMPTY_FRAME).at(-1), { address: 512, value: null, label: '', assigned: false })
})
