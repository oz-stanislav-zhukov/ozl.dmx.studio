import assert from 'node:assert/strict'
import test from 'node:test'
import { appliedStudioAuto, studioAutoConfigure, studioAutoMasterCap, studioAutoOwnership, studioAutoPartialConfigure, studioAutoTempo } from '../web/src/services/studioAuto.ts'

const draft = studioAuto => studioAuto === undefined ? {} : { studioAuto }
const state = (auto, extra = {}) => ({ config: draft(auto), running: false, capabilities: { studioAuto: 1 }, ...extra })

test('legacy or malformed status cannot grant delegated control', () => {
  const legacy = state(true, { capabilities: { lightingShow: 1 } })
  assert.equal(appliedStudioAuto(legacy), null)
  assert.deepEqual(studioAutoOwnership(legacy, draft(true), true, false, false), {
    state: 'legacy', applied: null, requested: false, pending: false, stopped: true, locked: false, disabled: true,
  })
  const unknown = studioAutoOwnership(state(), draft(true), true, false, false)
  assert.equal(unknown.state, 'unknown')
  assert(unknown.disabled && unknown.locked)
  assert.throws(() => studioAutoConfigure(legacy, draft(true), draft()), /Update the controller/)
  assert.equal(studioAutoConfigure(legacy, draft(false), draft()), undefined)
  assert.throws(() => studioAutoConfigure(state(), draft(true), draft()), /confirm light control/)
  assert.throws(() => studioAutoConfigure(state(false), draft('on'), draft(false)), /must be boolean/)
})

test('pending settings are independent of confirmed ownership; the last auto lock survives offline', () => {
  const on = studioAutoOwnership(state(false), draft(true), true, false, false)
  assert(on.pending && on.requested && !on.locked && !on.disabled)
  const off = studioAutoOwnership(state(true), draft(false), true, false, false)
  assert(off.pending && !off.requested && off.locked && !off.disabled)
  const offline = studioAutoOwnership(state(true), draft(false), false, false, false)
  assert.equal(offline.state, 'offline')
  assert(offline.pending && offline.locked && offline.disabled)
  assert(studioAutoOwnership(state(false), draft(false), true, true, false).disabled)
  assert(studioAutoOwnership(state(true, { running: true }), draft(true), true, false, false).disabled)
})

test('ownership writes require a confirmed stopped helper and an intentional change', () => {
  assert.equal(studioAutoConfigure(state(false), draft(true), draft(false)), true)
  assert.equal(studioAutoConfigure(state(true), draft(false), draft(true)), false)
  assert.equal(studioAutoConfigure(state(true), draft(false), draft(false)), undefined)
  assert.equal(studioAutoConfigure(state(true), draft(), draft(true)), undefined)
  assert.equal(studioAutoConfigure(state(true), draft(true), draft(false)), undefined)
  assert.throws(() => studioAutoConfigure(state(true, { running: true }), draft(false), draft(true)), /Stop DMX/)
  assert.throws(() => studioAutoConfigure(state(false, { running: true }), draft(true), draft(false)), /Stop DMX/)
})

test('partial configure never replays an unchanged master cap, manual sliders or optical interlocks', () => {
  const baseline = { studioAuto: false, intensity: 90, red: 60, width: 0, followDeck: false, showLasers: false }
  const edited = { ...baseline, intensity: 72, studioAuto: true }
  const pending = { action: 'configure', config: { ...edited, outputs: [], unknownSetting: true } }
  const actual = studioAutoPartialConfigure(state(false), pending, edited, baseline)
  assert.deepEqual(actual.config, { studioAuto: true, intensity: 72, outputs: [], unknownSetting: true })
  assert.equal(pending.config.width, 0, 'caller-owned config remains unchanged')
  assert.equal(studioAutoPartialConfigure(state(false, { capabilities: {} }), pending, edited, baseline), pending)
})

test('effective master limit is taken only from confirmed fresh diagnostic, not preset or draft', () => {
  const current = state(true, { config: { studioAuto: true, intensity: 255 }, studioAutoV1: { enabled: true, masterCap: 180 } })
  assert.equal(studioAutoMasterCap(current, true), 180)
  assert.equal(studioAutoMasterCap({ ...current, studioAutoV1: { enabled: true, masterCap: 0 } }, true), 0)
  assert.equal(studioAutoMasterCap({ ...current, studioAutoV1: undefined }, true), null)
  assert.equal(studioAutoMasterCap({ ...current, studioAutoV1: { enabled: false, masterCap: 180 } }, true), null)
  assert.equal(studioAutoMasterCap({ ...current, studioAutoV1: { enabled: true, masterCap: 1000 } }, true), null)
  assert.equal(studioAutoMasterCap(current, false), null)
})

test('automatic timing identifies real deck/reference samples and never claims stale or missing BPM', () => {
  const live = state(true, { clock: { source: 'deck', sourceOrigin: 'local', deck: 1, playing: true, bpm: 133.45 } })
  assert.deepEqual(studioAutoTempo(live, true), { kind: 'deck', deck: 1, origin: 'local', bpm: 133.45, paused: false })
  assert.deepEqual(studioAutoTempo({ ...live, clock: { source: 'manual', bpm: 120 } }, true), { kind: 'reference', bpm: 120 })
  assert.deepEqual(studioAutoTempo({ ...live, clock: { source: 'deck', deck: 0, sourceOrigin: 'unknown', bpm: 80, playing: false } }, true), {
    kind: 'deck', deck: null, origin: null, bpm: 80, paused: true,
  })
  assert.equal(studioAutoTempo(live, false), null)
  assert.equal(studioAutoTempo({ ...live, config: draft(false) }, true), null)
  assert.equal(studioAutoTempo({ ...live, clock: { source: 'manual', bpm: -5 } }, true), null)
  assert.equal(studioAutoTempo(state(true), true), null)
})
