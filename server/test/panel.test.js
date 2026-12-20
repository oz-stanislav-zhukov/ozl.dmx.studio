import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createApp } from '../app.js'
import { addInvite } from '../invite.js'

const key = size => randomBytes(size).toString('base64url')

test('a panel goes straight to its viewers and holds only the loaded tracks', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'ozl-panel-'))
  let time = Date.now()
  const app = createApp({ directory, now: () => time })
  await new Promise(done => app.server.listen(0, '127.0.0.1', done))
  t.after(async () => { await app.close(); rmSync(directory, { recursive: true, force: true }) })
  const base = `http://127.0.0.1:${app.server.address().port}/api/studio/v1`
  const call = async (method, path, body, token) => {
    const response = await fetch(base + path, { method, body: body && JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) } })
    return { status: response.status, body: await response.json() }
  }
  const { token } = (await call('POST', '/register', { login: 'someone', invite: addInvite(app.db), device: 'PC', salt: key(16), auth: key(32),
    wrapped: key(60), recoveryAuth: key(32), recoveryWrapped: key(60) })).body
  const frame = { decks: [], deckPresentationV1: { decks: [{ deck: 1, generation: 'aa', waveform: true, artwork: true }] }, progress: { 1: { phase: 'ready' } } }
  assert.equal((await fetch(base + '/people/oz_dj/panel')).status, 404)
  await call('PATCH', '/me', { nick: 'Oz_DJ', open: true }, token)
  assert.deepEqual((await call('POST', '/panel', { frame }, token)).body, { watching: 0, need: [] })
  const reader = (await fetch(base + '/people/oz_dj/panel')).body.pipeThrough(new TextDecoderStream()).getReader()
  let text = ''
  const until = async part => { while (!text.includes(part)) { const { value, done } = await reader.read(); if (done) return false; text += value } return true }
  assert.ok(await until('"have":[],"frame":' + JSON.stringify(frame)))
  assert.deepEqual((await call('POST', '/panel', { frame }, token)).body, { watching: 1, need: ['1/aa/waveform', '1/aa/artwork', '1/aa/detail'] })
  assert.equal((await call('POST', '/panel/asset', { deck: 1, generation: 'aa', kind: 'waveform', data: { version: 1 } }, token)).status, 200)
  assert.ok(await until('"have":["1/aa/waveform"]'))
  assert.deepEqual((await call('GET', '/people/oz_dj/panel/1/aa/waveform')).body, { version: 1 })
  assert.equal((await call('GET', '/people/oz_dj/panel/1/aa/detail')).status, 404)
  assert.equal((await call('POST', '/panel/asset', { deck: 1, generation: 'aa', kind: 'artwork', data: { src: 'https://x' } }, token)).status, 400)
  assert.equal((await call('POST', '/panel', { frame: { deckPresentationV1: { decks: [{ deck: 3, generation: 'x' }] } } }, token)).status, 400)
  assert.equal((await call('POST', '/panel', { frame })).status, 401)
  await call('POST', '/panel', { frame: { deckPresentationV1: { decks: [] } } }, token)
  assert.equal((await call('GET', '/people/oz_dj/panel/1/aa/waveform')).status, 404, 'the track left the deck')
  await call('PATCH', '/me', { open: false, record: false }, token)
  assert.equal((await call('POST', '/panel', { frame }, token)).body.error, 'recording-off')
  assert.equal((await fetch(base + '/people/oz_dj/panel')).status, 404)
})
