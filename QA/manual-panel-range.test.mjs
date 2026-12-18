import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { createServer } from '../web/node_modules/vite/dist/node/index.js'

const vite = await createServer({
  root: fileURLToPath(new URL('../web/', import.meta.url)), configFile: false,
  cacheDir: fileURLToPath(new URL('./.panel-cache/', import.meta.url)),
  server: { middlewareMode: true, ws: false, watch: null }, appType: 'custom',
})
after(() => vite.close())
const { manualDmxFixtures, manualDmxRows } = await vite.ssrLoadModule('/src/components/fixtures/manualDmxView.ts')
const { monitorFrames } = await vite.ssrLoadModule('/src/components/monitor/monitorData.ts')
const { readFixtureManualStatus } = await vite.ssrLoadModule('/src/services/fixtureManualWire.ts')
const { allowedManualOp, manualUpdate } = await vite.ssrLoadModule('/src/services/manualControl.ts')
const profile = JSON.parse(await readFile(new URL('../profiles/bekboes-dw-8bll-18ch.json', import.meta.url), 'utf8'))
const id = { universe: 1, address: 16, profile: profile.name }
const owner = 'e'.repeat(32)

function status() {
  const bytes = Array(512).fill(0)
  bytes[15] = 132
  bytes[16] = 139
  bytes[19] = 131
  bytes[20] = 125
  return {
    config: { patch: [{ ...id, motionEnabled: true }], customProfiles: { [profile.name]: structuredClone(profile) } },
    running: true, capabilities: { fixtureManual: 1 }, patchRevision: 'test-panel-epoch', frames: { '1': bytes },
    fixtureManualV1: { manualPanelMotion: 1, manualChannelAudio: 1, fixtures: [{
      id: '1:16', fixture: id, mode: 'manual', leaseOwnerId: owner, remainingMs: 15000,
      allowed: { write: true, release: true, capture: true, motion: true },
      values: { pan: 132, tilt: 139, panelPan: 131, panelTilt: 125 },
      audio: { panelPan: { source: 'bass', phase: 'tracking' } },
      ranges: {
        pan: { min: 90, max: 190 }, tilt: { min: 105, max: 169 },
        panelPan: { min: 113, max: 143 }, panelTilt: { min: 119, max: 137 },
      },
    }] },
  }
}
function inspect(input, owned = true) {
  const { snapshot } = readFixtureManualStatus(input, true, (_, controlling) => owned && controlling === owner)
  const [fixture] = manualDmxFixtures(input, snapshot.fixtures)
  const frame = monitorFrames(input, true).get(1)
  return { snapshot, fixture, rows: manualDmxRows(input, fixture, frame, true) }
}

test('exact pair and explicit new capability, no audio bind or extra movement slots', () => {
  const { fixture, rows, snapshot } = inspect(status())
  assert.equal(allowedManualOp(snapshot, fixture.state, 'update'), true)
  assert.deepEqual(rows.filter(row => row.range).map(row => row.address), [16, 17, 20, 21])
  assert.equal(rows[4].field, 'panelPan')
  assert.equal(rows[5].field, 'panelTilt')
  assert.equal(rows[4].audio, undefined)
  assert.equal(rows[5].audio, undefined)
  assert.deepEqual(manualUpdate(fixture.state, { panelPan: 141 }), { panelPan: 141 })
  assert.equal(manualUpdate(fixture.state, { panelPan: 141, panelTilt: 139 }), null)
  const old = status()
  delete old.fixtureManualV1.manualPanelMotion
  const previous = inspect(old)
  assert.deepEqual(previous.rows.filter(row => row.range).map(row => row.address), [16, 17])
  assert.equal(manualUpdate(previous.fixture.state, { panelPan: 130 }), null)
})

test('one missing/mismatched or widened partner, wrong map and disabled motion all close the pair', () => {
  for (const change of [
    s => { delete s.fixtureManualV1.fixtures[0].ranges.panelTilt },
    s => { s.fixtureManualV1.fixtures[0].ranges.panelTilt.max = 138 },
    s => { s.fixtureManualV1.fixtures[0].ranges.panelPan.min = 112 },
    s => { s.config.patch[0].motionEnabled = false },
    s => { s.config.customProfiles[profile.name].channels[5].source = 'panFine' },
    s => { s.frames['1'][20] = 126 },
    s => { s.frames['1'].pop() },
  ]) {
    const sample = status()
    change(sample)
    const { rows } = inspect(sample)
    assert.equal(rows[4].range, null)
    assert.equal(rows[5].range, null)
  }
})

test('controller stop and stale owner still deny both writes', () => {
  const live = status()
  let { snapshot, fixture } = inspect(live, false)
  assert.equal(allowedManualOp(snapshot, fixture.state, 'update'), false)
  live.running = false
  ;({ snapshot, fixture } = inspect(live))
  assert.equal(allowedManualOp(snapshot, fixture.state, 'update'), false)
})
