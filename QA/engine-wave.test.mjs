import test from 'node:test'
import assert from 'node:assert/strict'
import { shape } from '../web/src/services/engineWave.ts'

const measured = {
  duration: 2,
  binsPerSecond: 4,
  peaks: Float32Array.from([0, 0, 0, 0, .75, 0, 0, 0]),
  rms: Float32Array.from([0, 0, 0, 0, .53, 0, 0, 0]),
}

test('draw only the measured window from a controller envelope', () => {
  const quiet = shape(measured, 0, .5, 8)
  const pulse = shape(measured, 1, 1.2, 8)
  assert.match(quiet.outer, /^M0.0,50.0/)
  assert.notEqual(quiet.outer, pulse.outer)
  assert.notEqual(quiet.inner, pulse.inner)
  assert.ok(!pulse.outer.includes('NaN'))
  assert.equal(shape(measured, -2, -1, 8).outer, quiet.outer)
})

test('keep invalid waveform viewports empty', () => {
  for (const args of [[1, 0], [0, NaN], [0, 1, 1], [0, 1, 801]]) {
    assert.deepEqual(shape(measured, ...args), { outer: '', inner: '' })
  }
})
