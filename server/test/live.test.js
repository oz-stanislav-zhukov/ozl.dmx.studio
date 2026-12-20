import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createApp } from '../app.js'
import { addInvite } from '../invite.js'

const key = size => randomBytes(size).toString('base64url')

test('an open page hears at once what plays, and a closed one stops', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'ozl-live-'))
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
  assert.equal((await fetch(base + '/people/oz_dj/live')).status, 404)
  await call('PATCH', '/me', { nick: 'Oz_DJ', open: true }, token)

  const block = (await fetch(base + '/live?who=oz_dj,nobody')).body.pipeThrough(new TextDecoderStream()).getReader()
  let all = ''
  const seen = async part => { while (!all.includes(part)) all += (await block.read()).value }
  await seen('data: {"oz_dj":[],"nobody":false}')
  assert.equal((await fetch(base + '/live?who=')).status, 400)
  const reader = (await fetch(base + '/people/oz_dj/live')).body.pipeThrough(new TextDecoderStream()).getReader()
  let text = ''
  const until = async part => { while (!text.includes(part)) { const { value, done } = await reader.read(); if (done) return false; text += value } return true }
  const two = [{ title: 'One', artist: 'A' }, { title: 'Two', artist: '' }]
  assert.ok(await until('data: null'))
  assert.equal((await call('POST', '/live', { live: two }, token)).status, 200)
  assert.ok(await until('event: live\ndata: ' + JSON.stringify(two)))
  await seen('data: ' + JSON.stringify({ oz_dj: two, nobody: false }))
  assert.deepEqual((await call('GET', '/people/oz_dj')).body.live, two)
  for (const live of [[{}], [two[0], two[0], two[0]], 'x']) assert.equal((await call('POST', '/live', { live }, token)).status, 400)
  assert.equal((await call('POST', '/live', { live: two })).status, 401)
  assert.equal((await call('POST', '/light', { on: 1 }, token)).status, 400)
  await call('POST', '/light', { on: true }, token)
  assert.ok(await until('event: light\ndata: true'))
  await seen('event: light\ndata: {"oz_dj":true,"nobody":false}')
  assert.equal((await call('GET', '/people/oz_dj')).body.light, true)
  time += 60_000
  assert.equal((await call('GET', '/people/oz_dj')).body.light, false)
  assert.deepEqual((await call('GET', '/people/oz_dj')).body.live, [], 'a computer that went away is forgotten')
  await call('PATCH', '/me', { open: false, record: false }, token)
  assert.equal(await until('never'), false, 'the stream of a closed page ends')
  await seen('data: {"oz_dj":false,"nobody":false}')
  assert.equal((await call('POST', '/live', { live: two }, token)).body.error, 'recording-off')
})
