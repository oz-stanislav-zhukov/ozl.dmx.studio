import assert from 'node:assert/strict'
import { test } from 'node:test'
import { monitorReadout } from '../web/src/components/monitor/monitorReadout.ts'

const tap = {
  source: 'Engine master tap', enabled: true, available: true, state: 'listening', ageMs: 20,
  dbFS: -31, level: .58, bass: .4, mid: .2, high: .18, hit: .8,
  pulse: { bpm: 193, confidence: 1 },
}
const snapshot = {
  running: true,
  config: {
    musicMode: 'hybrid', audioGateDB: -60, followDeck: true,
    showStyle: 'energetic', showProgram: 'music',
    patch: [{ universe: 1, address: 1 }], outputs: [{ universe: 1, protocol: 'artnet' }],
  },
  clock: { source: 'deck', sourceOrigin: 'local', deck: 1, playing: true, bpm: 128.04, beat: 0 },
  showDirector: { stage: 'drop', trigger: 'downbeat_attack' },
  frames: { 1: Array(512).fill(0) },
}
const live = (status = snapshot, audio = tap) => monitorReadout(status, audio, true, false, false)

test('uses helper clock, applied input and last allowlisted decision, never optional pulse BPM', () => {
  const report = live()
  assert.equal(report.clock.bpm, 128.04)
  assert.equal(report.clock.beat, 1)
  assert.equal(report.clock.origin, 'local')
  assert.equal(report.input.master, true)
  assert.equal(report.input.db, -31)
  assert.equal(report.input.gate, -60)
  assert.equal(report.reason, 'trigger')
  assert.equal(report.trigger, 'downbeat_attack')
  const unsupported = live({ ...snapshot, showDirector: { stage: 'drop', trigger: 'not-reported' } })
  assert.equal(unsupported.trigger, null)
  assert.equal(unsupported.reason, 'unknown')
})

test('shows the actual issue separately from running and calculated frames', () => {
  assert.equal(live({ ...snapshot, running: false, error: 'FTDI write: input/output error' }).reason, 'outputError')
  const notSending = live({ ...snapshot, running: false, showDirector: { stage: 'idle' } })
  assert.equal(notSending.reason, 'preview')
  assert.notEqual(notSending.output.frames.length, 0)
  assert.equal(notSending.output.running, false)
  assert.equal(live({ ...snapshot, frames: {} }).reason, 'noFrame')
  assert.equal(live({ ...snapshot, config: { ...snapshot.config, outputs: [] } }).reason, 'noRoutes')
  const mismatch = live({ ...snapshot, config: { ...snapshot.config, patch: [{ universe: 2 }] } })
  assert.equal(mismatch.reason, 'unserved')
  assert.deepEqual(mismatch.output.unserved, [2])
  const partial = live({ ...snapshot, config: { ...snapshot.config, outputs: [{ protocol: 'artnet' }] } })
  assert.notEqual(partial.reason, 'unserved', 'partial route metadata cannot prove a mismatch')
})

test('separates real fallback/paused clock, stale/silent/missing audio and beat-only mode', () => {
  assert.equal(live({ ...snapshot, clock: { source: 'manual', bpm: 122 } }).reason, 'clockFallback')
  assert.equal(live({ ...snapshot, clock: { ...snapshot.clock, playing: false } }).reason, 'clockPaused')
  assert.equal(live({ ...snapshot, clock: undefined }).reason, 'noClock')
  assert.equal(live(snapshot, { ...tap, state: 'silent', dbFS: -72 }).reason, 'inputSilent')
  assert.equal(live(snapshot, { ...tap, state: 'stale', available: false }).reason, 'inputStale')
  assert.equal(live(snapshot, { ...tap, state: 'busy', available: false }).reason, 'inputBusy')
  assert.equal(live(snapshot, null).reason, 'inputUnavailable')
  const beat = live({ ...snapshot, config: { ...snapshot.config, musicMode: 'beat' } }, null)
  assert.equal(beat.input.state, 'beatOnly')
  assert.notEqual(beat.reason, 'inputUnavailable')
})

test('loading, offline and stale never display a retained BPM or imply active transmission', () => {
  const scopes = [
    [null, true, false, 'loading'],
    [snapshot, false, false, 'offline'],
    [snapshot, false, true, 'stale'],
  ]
  for (const [status, loading, expired, expected] of scopes) {
    const report = monitorReadout(status, tap, false, loading, expired)
    assert.equal(report.link, expected)
    assert.equal(report.reason, expected)
    assert.equal(report.clock.bpm, null)
    assert.equal(report.output.running, null)
    assert.equal(report.input.db, null)
    assert.equal(report.trigger, null)
  }
})
