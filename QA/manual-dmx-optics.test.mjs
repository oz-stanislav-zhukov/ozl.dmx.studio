import assert from 'node:assert/strict'
import { test, after } from 'node:test'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { createServer } from '../web/node_modules/vite/dist/node/index.js'

const vite = await createServer({
  root: fileURLToPath(new URL('../web/', import.meta.url)),
  configFile: false,
  server: { middlewareMode: true, ws: false, watch: null },
  appType: 'custom',
})
after(() => vite.close())
const { manualDmxOptics } = await vite.ssrLoadModule('/src/components/fixtures/manualDmxOptics.ts')
const { manualDmxFixtures, manualDmxRows } = await vite.ssrLoadModule('/src/components/fixtures/manualDmxView.ts')
const { monitorFrames, EMPTY_FRAME } = await vite.ssrLoadModule('/src/components/monitor/monitorData.ts')
const profile = JSON.parse(await readFile(new URL('../profiles/bekboes-dw-8bll-18ch.json', import.meta.url), 'utf8'))
const { name, channels } = profile
const patch = { universe: 1, address: 16, profile: name }
const opticalAddresses = [28, 29, 30, 31, 32]
const normal = {
  capabilities: { studioAuto: 1 }, studioAutoV1: { enabled: true }, running: true,
  config: { patch: [patch], studioAuto: true, showLasers: true, showYellowStrobe: true, customProfiles: { [name]: profile } },
  profiles: { [name]: channels.map(row => row.source) },
  frames: { '1': Array(512).fill(0) },
}

function subject(data = normal, connected = true, draft = null) {
  const [fixture] = manualDmxFixtures(data, [])
  const frame = monitorFrames(data, connected).get(fixture?.universe) ?? EMPTY_FRAME
  const rows = fixture ? manualDmxRows(data, fixture, frame, false) : []
  return { ...manualDmxOptics(data, connected, fixture, rows, draft), rows }
}

test('verified Studio Auto holds optical group off even with stored permissions; no other rows or permissions change', () => {
  const report = subject()
  assert.deepEqual(Object.keys(report.byAddress).map(Number), opticalAddresses)
  for (const address of opticalAddresses) {
    const row = report.rows.find(row => row.address === address)
    assert.equal(row.lock, 'protected')
    assert.equal(row.range, null)
    assert.equal(row.actual, 0)
    assert.equal(report.byAddress[address].state, 'auto-off')
  }
  assert.equal(report.byAddress[19], undefined, 'protect motor/unused zero channels without extra optics labels')
  assert.equal(report.byAddress[23], undefined, 'unused hardware strobe stays unchanged')
  assert.equal(report.byAddress[33], undefined, 'last macro stays unchanged')
})

test('manual applied remains protected at a real nonzero readback; draft differs without claiming it is applied', () => {
  const data = structuredClone(normal)
  data.config.studioAuto = false
  data.studioAutoV1.enabled = false
  data.frames['1'][31] = 47
  const report = subject(data, true, { studioAuto: true })
  assert.equal(report.byAddress[32].state, 'protected')
  assert.equal(report.rows.find(row => row.address === 32).actual, 47)
  assert.equal(report.pending, true)
  assert.equal(subject(data, true, { studioAuto: false }).pending, false)
  const keepActive = subject(normal, true, { studioAuto: false })
  assert.equal(keepActive.byAddress[28].state, 'auto-off')
  assert.equal(keepActive.pending, true)
})

test('missing frame and contradictory byte never read as confirmed off', () => {
  const empty = subject({ ...normal, frames: {} })
  assert.equal(empty.byAddress[31].state, 'auto-no-frame')
  const data = structuredClone(normal)
  data.frames['1'][30] = 8
  data.frames['1'][31] = null
  const mixed = subject(data)
  assert.equal(mixed.byAddress[29].state, 'auto-off')
  assert.equal(mixed.byAddress[31].state, 'auto-conflict')
  assert.equal(mixed.byAddress[32].state, 'auto-no-frame')
})

test('disconnect, old helper or diagnostic mismatch cannot confirm active policy', () => {
  assert.equal(subject(normal, false).byAddress[28].state, 'mode-unknown')
  for (const data of [
    { ...normal, capabilities: {} },
    { ...normal, studioAutoV1: undefined },
    { ...normal, studioAutoV1: { enabled: false } },
    { ...normal, profiles: {} },
  ]) {
    const report = subject(data, true, { studioAuto: false })
    assert.equal(report.byAddress[28].state, 'mode-unknown')
    assert.equal(report.pending, false)
  }
})

test('same applied relative shape works at another start, while a foreign/unmapped row cannot be decorated', () => {
  const moved = structuredClone(normal)
  moved.config.patch[0].address = 60
  const report = subject(moved)
  assert.equal(report.byAddress[28], undefined)
  assert.equal(report.byAddress[72].state, 'auto-off')
  const foreign = structuredClone(normal)
  foreign.config.patch[0].profile = 'Different fix'
  foreign.config.customProfiles['Different fix'] = { ...profile, name:'Different fix' }
  foreign.profiles['Different fix'] = channels.map(row => row.source)
  assert.deepEqual(subject(foreign).byAddress, {})
  const changed = structuredClone(normal)
  changed.config.customProfiles[name].channels[12].source = 'zero'
  const suspect = subject(changed)
  assert.equal(suspect.byAddress[28], undefined)
  assert.equal(suspect.byAddress[29].state, 'mode-unknown')
})
