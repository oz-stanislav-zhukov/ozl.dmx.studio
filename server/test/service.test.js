import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createApp } from '../app.js'
import { addInvite } from '../invite.js'

const key = size => randomBytes(size).toString('base64url')

async function setup(t) {
  const directory = mkdtempSync(join(tmpdir(), 'ozl-accounts-'))
  const app = createApp({ directory })
  await new Promise(done => app.server.listen(0, '127.0.0.1', done))
  t.after(async () => { await app.close(); rmSync(directory, { recursive: true, force: true }) })
  const base = `http://127.0.0.1:${app.server.address().port}/api/studio/v1`
  const call = async (method, path, body, token) => {
    const response = await fetch(base + path, { method, body: body && JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) } })
    return { status: response.status, body: await response.json() }
  }
  const person = (login, invite) => ({ login, invite, device: 'PC', salt: key(16), auth: key(32), wrapped: key(60),
    recoveryAuth: key(32), recoveryWrapped: key(60) })
  return { app, call, person }
}

test('an invite works once and accounts cannot see each other', async t => {
  const { app, call, person } = await setup(t)
  assert.equal((await call('POST', '/register', person('oz', 'NOPE'))).body.error, 'invite')
  const code = addInvite(app.db), a = person('oz', code.toLowerCase())
  const first = await call('POST', '/register', a)
  assert.equal(first.status, 200)
  assert.equal((await call('POST', '/register', person('other', code))).body.error, 'invite')
  const b = (await call('POST', '/register', person('other', addInvite(app.db)))).body
  const saved = await call('POST', '/snapshots', { base: '', data: key(200) }, first.body.token)
  const id = saved.body.snapshots[0].id
  assert.equal((await call('GET', '/snapshots/' + id, undefined, b.token)).status, 404)
  assert.equal((await call('GET', '/snapshots/' + id)).status, 401)
  await call('DELETE', '/devices/' + first.body.device, undefined, b.token)
  assert.equal((await call('GET', '/me', undefined, first.body.token)).status, 200)
  assert.equal((await call('POST', '/login', { login: 'oz', device: 'Mac', auth: key(32) })).body.error, 'wrong-password')
})

test('a taken login does not burn the invite', async t => {
  const { app, call, person } = await setup(t)
  await call('POST', '/register', person('oz', addInvite(app.db)))
  const code = addInvite(app.db)
  assert.equal((await call('POST', '/register', person('oz', code))).body.error, 'login-taken')
  assert.equal((await call('POST', '/register', person('oz2', code))).status, 200)
})

test('stale uploads are refused and only 20 versions stay', async t => {
  const { app, call, person } = await setup(t)
  const { token } = (await call('POST', '/register', person('oz', addInvite(app.db)))).body
  let base = ''
  for (let i = 0; i < 23; i++) base = (await call('POST', '/snapshots', { base, data: key(90) }, token)).body.snapshots[0].id
  assert.equal((await call('GET', '/me', undefined, token)).body.snapshots.length, 20)
  assert.equal((await call('POST', '/snapshots', { base: 'old', data: key(90) }, token)).status, 409)
  assert.equal((await call('POST', '/snapshots', { base: 'old', force: true, data: key(90) }, token)).status, 200)
})

test('guessing a password is limited and avatars must be pictures', async t => {
  const { app, call, person } = await setup(t)
  const { token } = (await call('POST', '/register', person('oz', addInvite(app.db)))).body
  const fake = 'data:image/png;base64,' + Buffer.from('<script>').toString('base64')
  assert.equal((await call('PATCH', '/me', { avatar: fake }, token)).body.error, 'invalid-avatar')
  let last
  for (let i = 0; i < 16; i++) last = await call('POST', '/login', { login: 'oz', device: 'x', auth: key(32) })
  assert.equal(last.status, 429)
})
