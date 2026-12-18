import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { createServer } from '../web/node_modules/vite/dist/node/index.js'

const vite = await createServer({
  root: fileURLToPath(new URL('../web/', import.meta.url)), configFile: false,
  cacheDir: fileURLToPath(new URL('./.axis-cache/', import.meta.url)),
  server: { middlewareMode: true, watch: null }, appType: 'custom',
})
after(() => vite.close())
const { manualDmxFixtures, manualDmxRows } = await vite.ssrLoadModule('/src/components/fixtures/manualDmxView.ts')
const { monitorFrames } = await vite.ssrLoadModule('/src/components/monitor/monitorData.ts')
const { readFixtureManualStatus } = await vite.ssrLoadModule('/src/services/fixtureManualWire.ts')
const { allowedManualOp } = await vite.ssrLoadModule('/src/services/manualControl.ts')

const profile = JSON.parse(await readFile(new URL('../profiles/bekboes-dw-8bll-18ch.json', import.meta.url), 'utf8'))
const exact = { universe: 1, address: 16, profile: profile.name }
const who = 'f'.repeat(32)
const stamp = 'applied-axis-epoch'
function fixture(mode = 'manual') {
  const bytes = Array(512).fill(0)
  bytes[15] = 133
  bytes[16] = 144
  bytes[21] = 37
  return {
    config: {
      patch: [{ ...exact, motionEnabled: true }],
      customProfiles: { [profile.name]: structuredClone(profile) },
    },
    capabilities: { fixtureManual: 1 }, patchRevision: stamp, running: true, frames: { '1': bytes },
    fixtureManualV1: {
      isolatedLightBytes: true, manualChannelAudio: 1, fixtures: [{
        id: '1:16', fixture: exact, mode, leaseOwnerId: who, remainingMs: 19_200,
        values: { pan: 133, tilt: 144, intensity: 37, panelPan: 116 },
        ranges: {
          pan: { min: 93, max: 217 }, tilt: { min: 120, max: 168 },
          intensity: { min: 0, max: 140 }, panelPan: { min: 25, max: 200 },
        },
        allowed: { motion: true, capture: mode === 'music', release: mode === 'manual', write: mode === 'manual' },
        audio: { pan: { source: 'bass', phase: 'tracking' } },
      }],
    },
  }
}
function inspect(status, connected = true, own = true) {
  const { snapshot } = readFixtureManualStatus(status, connected, (_, token) => own && token === who)
  const [active] = manualDmxFixtures(status, snapshot.fixtures)
  return {
    display: manualDmxRows(status, active, monitorFrames(status, connected).get(1) ?? { values: [], received: 0 }, true),
    write: !!active.state && allowedManualOp(snapshot, active.state, 'update'),
  }
}
const axes = display => display.filter(row => (row.field === 'pan' || row.field === 'tilt') && row.range)
const rowsAt = (display, ...addresses) => addresses.map(address => display.find(row => row.address === address))

test('exact applied BEK axes only; bounded helper bytes and no axis audio metadata', () => {
  const { display, write } = inspect(fixture())
  assert.equal(write, true)
  assert.deepEqual(axes(display).map(row => [row.address, row.field, row.range, row.audio]), [
    [16, 'pan', { min: 93, max: 217, value: 133 }, undefined],
    [17, 'tilt', { min: 120, max: 168, value: 144 }, undefined],
  ])
  for (const row of rowsAt(display, 18, 19, 20, 21, 23, 28, 29, 30, 31, 32, 33)) {
    assert.equal(row.range, null)
    assert.equal(row.field, undefined)
    assert.equal(row.lock, row.address === 20 || row.address === 21 ? 'movement' : 'protected')
  }
  assert.equal(display[6].range.value, 37, 'ordinary brightness remains available')
})

test('no writable axes when opt-in, exact map, complete matching frame or safe cap is absent', () => {
  for (const change of [
    s => { s.config.patch[0].motionEnabled = false },
    s => { s.fixtureManualV1.fixtures[0].allowed.motion = false },
    s => { s.fixtureManualV1.fixtures[0].transitioning = true },
    s => { s.config.customProfiles[profile.name].channels[7].source = 'pan' },
    s => { s.config.customProfiles[profile.name].channels[8].source = 'blue' },
    s => { s.fixtureManualV1.fixtures[0] = { ...s.fixtureManualV1.fixtures[0], id: '1:17', fixture: { ...exact, address: 17 } } },
    s => { s.config.patch.push({ ...exact, address: 17 }) },
    s => { s.frames['1'].pop() },
  ]) {
    const status = fixture()
    change(status)
    assert.deepEqual(axes(inspect(status).display), [])
  }
  const status = fixture()
  status.fixtureManualV1.fixtures[0].ranges.pan.max = 236
  status.frames['1'][16]++
  assert.deepEqual(rowsAt(inspect(status).display, 16, 17).map(row => row.lock), ['axis-range', 'axis-range'])
})

test('confirmed axis readback in Auto, but no writes when stopped, disconnected, not leased or wrong owner', () => {
  const auto = inspect(fixture('music'))
  assert.equal(auto.write, false)
  assert.deepEqual(axes(auto.display).map(row => row.actual), [133, 144])
  assert.equal(inspect({ ...fixture(), running: false }).write, false)
  assert.equal(inspect(fixture(), false).write, false)
  assert.equal(inspect(fixture(), true, false).write, false)
  const expired = fixture()
  expired.fixtureManualV1.fixtures[0].remainingMs = 0
  assert.equal(inspect(expired).write, false)
})
