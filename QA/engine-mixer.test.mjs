import assert from 'node:assert/strict'
import test from 'node:test'
import { engineMixer } from '../web/src/services/engineMixer.ts'

const missing = { ch1: null, ch2: null, crossfader: null, crossfaderEnabled: null }
const sample = (fields = {}) => ({ engine: { deckMixer: { source: 'nh10-planck', ageMs: 0, ...fields } } })

test('measured zero and end stops differ from absent positions', () => {
  for (const x of [0, .25, .5, .86, 1]) {
    const readings = { ch1: 0, ch2: 1, crossfader: x, crossfaderEnabled: false }
    assert.deepEqual(engineMixer(sample(readings), true, 0), readings)
  }
  assert.deepEqual(engineMixer(sample({ ch1: null, ch2: 0 }), true, 0), { ...missing, ch2: 0 })
})

test('a genuine physical position does not require an enabled bit, and Reverse does not mirror it', () => {
  const raw = sample({ ch1: .34, crossfader: .13, crossfaderReverse: true })
  assert.deepEqual(engineMixer(raw, true, 10), { ...missing, ch1: .34, crossfader: .13 })
  assert.deepEqual(engineMixer(sample({ crossfaderEnabled: true }), true, 0),
    { ...missing, crossfaderEnabled: true })
  assert.deepEqual(engineMixer(sample({ crossfaderEnabled: false }), true, 0),
    { ...missing, crossfaderEnabled: false })
})

test('out of range/non numeric values and incorrect boolean types fail independently', () => {
  for (const invalid of [-1, 1.001, NaN, Infinity, -Infinity, '0', '0.42', false, {}, [], null, undefined]) {
    assert.deepEqual(engineMixer(sample({ ch1: invalid, ch2: .26, crossfader: invalid, crossfaderEnabled: 'false' }), true, 0),
      { ...missing, ch2: .26 })
  }
})

test('native sample age plus browser elapsed/RTT fails closed, including flags', () => {
  const raw = sample({ ageMs: 700, ch1: .65, ch2: .24, crossfader: .85, crossfaderEnabled: true })
  assert.equal(engineMixer(raw, true, 799.5).ch1, .65)
  assert.deepEqual(engineMixer(raw, true, 800), missing)
  for (const elapsed of [NaN, Infinity, -1, 1500, '0']) assert.deepEqual(engineMixer(raw, true, elapsed), missing)
  for (const ageMs of [NaN, Infinity, -1, 1500, undefined, null, '0']) {
    assert.deepEqual(engineMixer(sample({ ageMs, ch1: 1, crossfaderEnabled: false }), true, 0), missing)
  }
  assert.deepEqual(engineMixer(raw, false, 0), missing)
})

test('the explicitly attributed NH10 Planck sample is the only accepted source', () => {
  for (const source of [undefined, null, 'audio', 'peer:1', 'stage-linq', 'NH10-PLANCK', 'nh10-planck ']) {
    assert.deepEqual(engineMixer(sample({ source, ch1: 1, ch2: 1, crossfader: 1, crossfaderEnabled: false }), true, 0), missing)
  }
})

test('no sample is invented from audio, current deck, config, or other shapes', () => {
  const other = { running: true, audio: { level: .2, left: .2, right: .76 }, decks: [{ deck: 1, level: 1, playing: true }],
    config: { crossfader: .5, ch1: 1, ch2: 1 }, deckMixer: { ageMs: 0, ch1: .5, ch2: .5, crossfader: .5 } }
  for (const raw of [null, undefined, {}, [], other, { engine: null }, { engine: { deckMixer: [{ ageMs: 0, ch1: 1 }] } }]) {
    assert.deepEqual(engineMixer(raw, true, 0), missing)
  }
})
