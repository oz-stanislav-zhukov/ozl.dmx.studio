import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from '../web/node_modules/vite/dist/node/index.js'

const vite = await createServer({
  root: fileURLToPath(new URL('../web/', import.meta.url)),
  configFile: false,
  server: { middlewareMode: true, watch: null },
  appType: 'custom',
})
after(() => vite.close())
const { bekboesPatchNotice } = await vite.ssrLoadModule('/src/components/fixtures/bekboesPatchNotice.ts')
const profile = JSON.parse(await readFile(new URL('../profiles/bekboes-dw-8bll-18ch.json', import.meta.url), 'utf8'))
const { name } = profile
const patch = [{ profile: name, universe: 1, address: 16, motionEnabled: false, x: .7 }]
const config = { patch, customProfiles: { [name]: profile } }
const status = { config, profiles: { [name]: profile.channels.map(c => c.source) } }

test('confirmed current map has no warning; labels, notes and manual draft values do not change identity', () => {
  const draft = structuredClone(config)
  draft.patch[0].x = .6
  draft.patch[0].motionEnabled = true
  draft.customProfiles[name].notes = 'Informational notes'
  draft.customProfiles[name].channels[0].label = 'The pan channel'
  assert.equal(bekboesPatchNotice(draft, status, true), null)
})

test('unconfirmed address, universe or similar-named profile stays actionable', () => {
  for (const changes of [{ address: 17 }, { universe: 2 }, { profile: 'BEKBOES DW-8BLL 16CH' }]) {
    const newer = { ...config, patch: [{ ...patch[0], ...changes }] }
    assert.equal(bekboesPatchNotice(newer, status, true), 'mismatch')
    assert.equal(bekboesPatchNotice(config, { ...status, config: newer }, true), 'mismatch')
  }
  assert.equal(bekboesPatchNotice(config, { ...status, config: { ...config, patch: [] } }, true), 'mismatch')
  assert.equal(bekboesPatchNotice({ ...config, patch: [] }, status, true), 'mismatch')
})

test('another fixture overlaps the confirmed channels or repeats the map at an unconfirmed address', () => {
  const other = { profile: 'Other RGB', universe: 1, address: 13 }
  const extra = { ...status, profiles: { ...status.profiles, 'Other RGB': ['red', 'green', 'blue', 'white'] } }
  for (const row of [other, { ...other, address: 33 }, { ...patch[0], address: 128 }]) {
    assert.equal(bekboesPatchNotice({ ...config, patch: [...patch, row] }, extra, true), 'mismatch')
  }
  assert.equal(bekboesPatchNotice({ ...config, patch: [...patch, { ...other, address: 34 }] }, extra, true), null)
})

test('exact channel order, pan cap and helper summary must all match', () => {
  for (const edit of [
    p => { p.channels[0].max = 255 },
    p => { p.channels[8].source = 'blue' },
    p => { p.channels[1].value = 0 },
    p => { p.channels.pop() },
  ]) {
    const bad = structuredClone(config)
    edit(bad.customProfiles[name])
    assert.equal(bekboesPatchNotice(bad, status, true), 'mismatch')
    assert.equal(bekboesPatchNotice(config, { ...status, config: bad }, true), 'mismatch')
  }
  const wrongSummary = { ...status, profiles: { [name]: [...status.profiles[name]].reverse() } }
  assert.equal(bekboesPatchNotice(config, wrongSummary, true), 'mismatch')
  assert.equal(bekboesPatchNotice({ ...config, customProfiles: {} }, status, true), 'mismatch')
})

test('offline, unconfirmed maps have no false confirmation, unrelated or empty patches have no nag', () => {
  assert.equal(bekboesPatchNotice(config, status, false), 'unknown')
  assert.equal(bekboesPatchNotice(config, null, false), 'unknown')
  assert.equal(bekboesPatchNotice(config, { ...status, profiles: {} }, true), 'unknown')
  assert.equal(bekboesPatchNotice(config, { ...status, config: { ...config, customProfiles: {} } }, true), 'unknown')
  assert.equal(bekboesPatchNotice({ patch: [] }, null, false), null)
  const unrelated = { patch: [{ profile: 'LED Par', universe: 1, address: 16 }] }
  assert.equal(bekboesPatchNotice(unrelated, { config: unrelated, profiles: {} }, true), null)
})
