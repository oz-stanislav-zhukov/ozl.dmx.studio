import assert from 'node:assert/strict'
import { test } from 'node:test'
import { showProgramDiagnostic } from '../../src/components/audio/showProgramDiagnostic.ts'
import { audioFlow } from '../../src/components/audio/audioFlow.ts'

const fixtureName = 'BEKBOES DW-8BLL 18CH'
const sources = [
  'pan', 'tilt', 'zero', 'zero', 'panelPan', 'panelTilt', 'intensity', 'zero', 'red', 'green', 'blue', 'white',
  'laserRed1', 'laserRed2', 'laserGreen1', 'laserGreen2', 'yellowStrobe', 'zero',
]

function setup() {
  const status = {
    capabilities: { showDirector: 1 }, running: true, frames: { 1: Array(512).fill(0) },
    config: {
      showProgram: 'music', musicMode: 'hybrid', showStyle: 'balanced',
      showLasers: true, showLEDStrobe: true, showYellowStrobe: true, showYellowSpeed: 201,
      patch: [{ profile: fixtureName, address: 16, universe: 1 }], outputs: [{ universe: 1 }],
      customProfiles: { [fixtureName]: { channels: sources.map(source => ({ source })) } },
    },
    showDirector: { stage: 'groove' },
    profiles: { [fixtureName]: sources },
    clock: { source: 'deck', playing: true },
  }
  const audio = { enabled: true, available: true, ageMs: 60, level: .62, state: 'listening' }
  const draft = { ...status.config }
  return { status, audio, draft }
}
const rules = d => d.effects.map(e => e.rule)

test('the real Tempo-only status explains all inactive checked opt-ins', () => {
  const { status, audio, draft } = setup()
  status.config.musicMode = 'beat'
  status.showDirector.stage = 'beat'
  const result = showProgramDiagnostic(status, true, { ...audio, enabled: false, available: false }, draft)
  assert.equal(result.waitingConfig, true)
  assert.equal(result.stage, 'beat')
  assert.deepEqual(rules(result), ['tempo', 'tempo', 'tempo'])
  assert.ok(result.effects.every(e => e.applied === true))
})

test('report sample and relative-to-absolute channel addresses, not fixture activity', () => {
  const { status, audio, draft } = setup()
  status.frames[1][31] = 201
  const result = showProgramDiagnostic(status, true, audio, draft)
  assert.deepEqual(rules(result), ['frameZero', 'readyLED', 'frameNonzero'])
  assert.deepEqual(result.effects[0].slots.map(s => s.address), [28, 29, 30, 31])
  assert.deepEqual(result.effects[2].slots, [{ universe: 1, address: 32 }])
  assert.deepEqual(result.effects.map(e => e.sample), [0, null, 201])
})

test('stopped, paused, stale, silent and disconnected never imply optical activity', () => {
  const { status, audio, draft } = setup()
  status.frames[1][31] = 201
  for (const [rule, s, connected, a] of [
    ['stopped', { ...status, running: false }, true, audio],
    ['paused', { ...status, clock: { source: 'deck', playing: false } }, true, audio],
    ['offline', status, false, audio],
    ['noAudio', status, true, { ...audio, ageMs: 301 }],
    ['silent', status, true, { ...audio, state: 'silent' }],
    ['unsupported', { ...status, capabilities: {} }, true, audio],
  ]) {
    const result = showProgramDiagnostic(s, connected, a, draft)
    assert.deepEqual(rules(result), [rule, rule, rule])
    assert.ok(result.effects.every(e => e.sample === null))
  }
})

test('draft changes and legacy capability cannot masquerade as applied Studio Auto', () => {
  const { status, audio, draft } = setup()
  const legacy = showProgramDiagnostic(status, true, audio, { ...draft, studioAuto: true, showYellowStrobe: false })
  assert.equal(legacy.auto, false)
  assert.equal(legacy.waitingConfig, true)
  assert.equal(legacy.effects[2].applied, true)
  status.capabilities.studioAuto = 1
  status.config.studioAuto = true
  status.studioAutoV1 = { enabled: true, masterCap: 180 }
  status.config.musicMode = 'beat' // a stored manual trim, not effective
  assert.deepEqual(rules(showProgramDiagnostic(status, true, audio, draft)), ['protected', 'readyLED', 'protected'])
})

test('require matching applied maps, nonzero max, configured route and coherent frame', () => {
  const { status, audio, draft } = setup()
  status.config.customProfiles[fixtureName].channels[16].max = 0
  assert.equal(showProgramDiagnostic(status, true, audio, draft).effects[2].rule, 'noMapping')
  status.config.outputs = [{ universe: 2 }]
  assert.equal(showProgramDiagnostic(status, true, audio, draft).effects[0].rule, 'noRoute')
  status.config.outputs = [{ universe: 1 }]
  status.frames[1][27] = undefined
  assert.equal(showProgramDiagnostic(status, true, audio, draft).effects[0].rule, 'noFrame')
})

test('confirmed Studio keeps actual audio and a named tempo reference independent of dormant manual Beat', () => {
  const { status, audio } = setup()
  status.capabilities.studioAuto = 1
  status.config.studioAuto = true
  status.studioAutoV1 = { enabled: true, masterCap: 180, showPhraseBeats: 16 }
  status.config.musicMode = 'beat'
  status.config.showStyle = 'manual'
  status.config.followDeck = false
  status.config.showProgram = 'phrases'
  status.config.showPhraseBeats = 8
  status.clock = { source: 'manual', bpm: 120, playing: false }
  audio.dbFS = -18
  let flow = audioFlow(status, audio, true, false)
  assert.equal(flow.studioAuto, true)
  assert.equal(flow.mode, 'hybrid')
  assert.equal(flow.input.state, 'signal')
  assert.equal(flow.input.hasSamples, true)
  assert.equal(flow.input.db, -18)
  assert.equal(flow.clock.kind, 'reference')
  assert.equal(flow.clock.follows, true)
  assert.deepEqual([flow.show.program, flow.show.style, flow.show.phraseBeats], ['music', 'balanced', 16])
  // Studio Auto honors a stored visual style (helper studioAutoValue).
  status.config.showStyle = 'energetic'
  assert.equal(audioFlow(status, audio, true, false).show.style, 'energetic')
  status.config.showStyle = 'manual'
  flow = audioFlow(status, { ...audio, available: false, state: 'stale' }, true, false)
  assert.equal(flow.input.hasSamples, false)
  assert.equal(flow.input.state, 'stale')
  flow = audioFlow(status, audio, false, false)
  assert.equal(flow.input.hasSamples, false)
  assert.equal(flow.clock.bpm, null)
  delete status.studioAutoV1
  flow = audioFlow(status, audio, true, false)
  assert.equal(flow.mode, 'beat')
  assert.equal(flow.input.hasSamples, false)
  assert.equal(flow.input.state, 'beatOnly')
})
