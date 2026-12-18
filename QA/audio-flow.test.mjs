import assert from 'node:assert/strict'
import { test } from 'node:test'
import { audioFlow } from '../web/src/components/audio/audioFlow.ts'

const tap = {
  source: 'Engine master tap', enabled: true, available: true, state: 'silent',
  ageMs: 48, sampleRate: 48000, dbFS: -68, hit: .3,
}
const make = (change = {}) => ({
  running: false,
  config: {
    musicMode: 'hybrid', audioGateDB: -60, audioGain: 2,
    showProgram: 'music', showStyle: 'energetic', showPhraseBeats: 16, followDeck: true,
    outputs: [{ protocol: 'artnet', universe: 1 }],
    patch: [{ universe: 1 }, { universe: 2 }],
  },
  showDirector: { stage: 'break' },
  clock: { source: 'deck', sourceOrigin: 'local', deck: 1, playing: true, bpm: 127.94, beat: 2.82 },
  frames: { 1: [0, 130, ...Array(510).fill(0)] },
  ...change,
})

test('raw measured level is below the applied gate even with +6 dB analysis gain', () => {
  const state = audioFlow(make(), tap, true, false)
  assert.equal(state.input.state, 'silent')
  assert.equal(state.input.db, -68)
  assert.equal(state.input.gate, -60)
  assert.equal(state.input.master, true)
  assert.equal(state.input.hit, .3)
  assert.equal(state.clock.bpm, 127.94)
  assert.equal(state.clock.beat, 3)
  assert.equal(state.show.stage, 'break')
})

test('output is distinct from a nonzero calculated frame and missing route', () => {
  const state = audioFlow(make(), tap, true, false)
  assert.equal(state.output.running, false)
  assert.deepEqual(state.output.frames, [{ universe: 1, complete: true }])
  assert.deepEqual(state.output.unserved, [2])
  assert.deepEqual(state.output.protocols, ['artnet'])
  const active = audioFlow(make({ running: true, frames: undefined }), tap, true, false)
  assert.equal(active.output.running, true)
  assert.deepEqual(active.output.frames, [])
})

test('known stale or missing link does not retain a clock, signal, route, error, or preview', () => {
  const stale = audioFlow(make(), { ...tap, state: 'stale' }, true, false)
  assert.equal(stale.input.state, 'stale')
  assert.equal(stale.input.db, null)
  assert.equal(stale.input.hit, null)
  const offline = audioFlow(make({ running: true, error: 'old' }), tap, false, false)
  assert.equal(offline.link, 'offline')
  assert.equal(offline.clock.bpm, null)
  assert.equal(offline.show.stage, null)
  assert.equal(offline.output.running, null)
  assert.deepEqual(offline.output.frames, [])
  assert.equal(offline.output.error, '')
})

test('helper states are distinct and Beat deliberately does not claim live audio', () => {
  for (const value of ['busy', 'unavailable', 'connecting']) {
    const state = audioFlow(make(), { ...tap, state: value, available: false }, true, false)
    assert.equal(state.input.state, value === 'connecting' ? 'starting' : value)
    assert.equal(state.input.hasSamples, false)
  }
  const cfg = { ...make().config, musicMode: 'beat' }
  const beat = audioFlow(make({ config: cfg }), tap, true, false)
  assert.equal(beat.input.state, 'beatOnly')
  assert.equal(beat.input.db, null)
  assert.equal(beat.clock.kind, 'deck')
  const manualClock = { source: 'manual', bpm: 121, beat: 2.5, playing: false, deck: 0 }
  const fallback = audioFlow(make({ config: cfg, clock: manualClock }), tap, true, false)
  assert.equal(fallback.clock.kind, 'fallback')
  assert.equal(fallback.clock.beat, null)
  const off = audioFlow(make({ config: { ...cfg, musicMode: 'off', followDeck: false }, clock: manualClock }), tap, true, false)
  assert.equal(off.input.state, 'off')
  assert.equal(off.clock.kind, 'manual')
})

test('invalid or unknown contracts do not become fabricated readings', () => {
  const cfg = { ...make().config, outputs: [{ protocol: 'ftdi', universe: '1' }] }
  const corrupted = audioFlow(make({
    config: cfg,
    clock: { source: 'deck', bpm: Number.NaN, beat: 4, playing: 'unknown' },
    showDirector: { stage: 'unknown' },
    frames: { 1: [null, 256], 2: [0, null, 40], 3: Array(513).fill(255) },
  }), { ...tap, ageMs: -1 }, true, false)
  assert.equal(corrupted.clock.bpm, null)
  assert.equal(corrupted.clock.beat, null)
  assert.equal(corrupted.clock.playing, null)
  assert.equal(corrupted.show.stage, null)
  assert.equal(corrupted.input.hasSamples, false)
  assert.equal(corrupted.output.routes, null)
  assert.deepEqual(corrupted.output.unserved, [])
  assert.deepEqual(corrupted.output.frames, [{ universe: 2, complete: false }])
})
