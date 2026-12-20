'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { randomBytes } = require('node:crypto')
const { cookieName, loginPath, logoutPath } = require('../ny27-admin-access.cjs')
const { channels, createNy27Orders, registerNy27OrdersIpc, secureNy27OrdersSession } = require('../ny27-orders.cjs')

const origin = 'https://127.0.0.1:38741'
const local = 'http://127.0.0.1:38742'
const sessionPath = '/api/admin/session'
const listPath = '/api/admin/requests'
const id = 'a1088e90-7475-445f-828b-6515101781d2'
const second = 'a1088e90-7475-445f-828b-6515101781d3'
const sample = () => randomBytes(32).toString('base64url')
const row = (overrides = {}) => ({ id, title: 'Track', artist: 'Artist', name: 'Requester', status: 'queued',
  createdAt: 1700000000000, revision: 1, ...overrides })
const json = (value, status = 200) => new Response(JSON.stringify(value), { status,
  headers: { 'Content-Type': 'application/json' } })

function makeFixture() {
  let saved = true, encrypted = true, cookie = null, fakePass = false, realTime = 1800000000000
  const key = sample(), csrf = sample()
  const logs = []
  const state = { rows: [row()], session: 'studio', login: 'ok', patch: 'ok', beforeWrite: null }
  const vault = { available: async () => encrypted, exists: async () => saved, read: async () => saved ? key : null }
  const partition = {
    cookies: {
      get: async ({name} = {}) => [{ name: 'ny27_admin', value: 'off-limits' }, cookie]
        .filter(c => c && (c.name !== 'ny27_admin' || fakePass) && (!name || c.name === name)),
      remove: async (_url, name) => { if (name === cookieName) cookie = null },
    },
    async fetch(address, options) {
      const path = address.slice(origin.length)
      assert(address.startsWith(origin + '/'))
      assert.equal(options.redirect, 'error')
      assert.equal(options.credentials, 'include')
      assert.equal(options.cache, 'no-store')
      const { method, headers, body, signal } = options
      assert(signal instanceof AbortSignal)
      logs.push({ path, method })
      if (path === loginPath) {
        assert.equal(method, 'POST')
        assert.equal(headers.Authorization, 'Bearer ' + key)
        assert.equal(headers.Origin, origin)
        assert.equal(body, '{}')
        if (state.login === 'rejected') return json({ error: 'invalid_studio_key' }, 401)
        cookie = { name: cookieName, domain: '127.0.0.1', path: '/', hostOnly: true, secure: true,
          httpOnly: true, sameSite: 'strict', value: sample(), expirationDate: Date.now()/1000 + 3600 }
        return json({ ok: true, scope: 'orders' })
      }
      assert.equal(headers.Authorization, undefined)
      if (path === logoutPath) {
        assert.equal(method, 'POST')
        cookie = null
        return new Response(null, { status: 204 })
      }
      assert(cookie, 'no official reads or writes without a native cookie')
      if (path === sessionPath) {
        assert.equal(method, 'GET')
        if (state.session === 'revoked') return json({ configured: true, authenticated: false })
        if (state.session === 'password') return json({ configured: true, authenticated: true, authMethod: 'password', csrf })
        return json({ configured: true, authenticated: true, authMethod: 'studio', scope: 'orders', csrf })
      }
      if (path === listPath) {
        assert.equal(method, 'GET')
        return json({ requests: state.rows })
      }
      assert.fail('unexpected Electron fetch route')
    },
  }
  async function sendPatch(address, {headers, body, signal}) {
    assert.equal(address, origin + listPath + '/' + id)
    assert.equal(headers['X-NY27-CSRF'] === csrf, true)
    assert.equal(headers.Cookie === cookieName + '=' + cookie.value, true)
    assert.equal(headers.Origin, origin)
    assert.equal(headers['Content-Length'], Buffer.byteLength(body))
    assert.equal(headers.Authorization, undefined)
    logs.push({ method: 'PATCH', path: listPath + '/' + id })
    const change = JSON.parse(body)
    if (state.beforeWrite) await state.beforeWrite(signal)
    if (state.patch === 'stale') return json({ error: 'stale' }, 409)
    if (state.patch === 'not-found') return json({ error: 'not_found' }, 404)
    if (state.patch === 'ambiguous') {
      state.rows[0] = row({ status: change.status, revision: change.revision + 1 })
      throw Error('private transport details must not escape')
    }
    state.rows[0] = row({ status: change.status, revision: change.revision + 1 })
    return json({ request: state.rows[0] })
  }
  async function sendPost(address, {headers, body}) {
    if (address.endsWith('/track')) {
      const { force, ...track } = JSON.parse(body)
      assert.equal(headers['X-NY27-CSRF'] === csrf, true)
      if (state.taken && !force) return json({ error: 'taken' }, 409)
      return json({ track: { id, ...track, updatedAt: 1, expired: false } })
    }
    assert.equal(address, origin + listPath + '/' + id + '/archive')
    assert.equal(headers['X-NY27-CSRF'] === csrf, true)
    assert.equal(headers.Origin, origin)
    const change = JSON.parse(body)
    assert.deepEqual(Object.keys(change).sort(), ['confirm', 'revision'])
    assert.equal(change.confirm, true)
    logs.push({ method: 'POST', path: listPath + '/' + id + '/archive' })
    state.rows = state.rows.filter(r => r.id !== id)
    return new Response(null, { status: 204 })
  }
  const orders = createNy27Orders(vault, () => partition, origin, () => realTime, { sendPatch, sendPost })
  return { orders, logs, state, partition,
    get cookie() { return cookie }, saved: value => { saved = value }, protection: value => { encrypted = value },
    password: value => { fakePass = value }, clock: then => { realTime = then }, time: () => realTime,
  }
}

test('empty key and unavailable protection fail closed without making a request', async () => {
  const o = makeFixture()
  o.saved(false)
  assert.deepEqual(await o.orders.list(), { ok: false, code: 'not-configured' })
  o.protection(false)
  assert.deepEqual(await o.orders.status(), { ok: false, code: 'storage-unavailable' })
  assert.deepEqual(o.logs, [])
})

test('a track report waits for other work, is mine or refused, and keeps the rows', async () => {
  const o = makeFixture()
  const report = { id, state: 'searching', progress: 0, source: '', label: '', force: false }
  const [list, first] = await Promise.all([o.orders.list(), o.orders.setTrack(report)])
  assert.equal(list.ok, true)
  assert.deepEqual(first.value.track, { id, state: 'searching', progress: 0, source: '', label: '', mine: true, expired: false })
  o.state.taken = true
  assert.deepEqual(await o.orders.setTrack(report), { ok: false, code: 'taken' })
  assert.deepEqual(await o.orders.setTrack({ ...report, state: 'other' }), { ok: false, code: 'invalid-input' })
  assert.equal((await o.orders.archive({ id, revision: 1 })).ok, true)
})

test('archive (site delete) needs a fresh known row and sends confirm:true once', async () => {
  const o = makeFixture()
  assert.equal(o.orders.delete, undefined)
  assert.deepEqual(await o.orders.archive({ id, revision: 1 }), { ok: false, code: 'stale' })
  await o.orders.list()
  assert.deepEqual(await o.orders.archive({ id, revision: 2 }), { ok: false, code: 'stale' })
  assert.deepEqual(await o.orders.archive({ id: '../x', revision: 1 }), { ok: false, code: 'invalid-input' })
  assert.deepEqual(await o.orders.archive({ id, revision: 1 }), { ok: true, value: { id } })
  assert.deepEqual(await o.orders.archive({ id, revision: 1 }), { ok: false, code: 'stale' })
  assert.equal(o.logs.filter(x => x.method === 'POST' && x.path.endsWith('/archive')).length, 1)
})

test('scoped session, known official rows, exact status transition', async () => {
  const o = makeFixture()
  assert.equal(o.orders.delete, undefined)
  assert.deepEqual(await o.orders.setStatus({ id, revision: 1, status: 'played' }), { ok: false, code: 'stale' })
  assert.deepEqual(await o.orders.status(), { ok: true, value: { authenticated: true } })
  assert.deepEqual(await o.orders.list(), { ok: true, value: { requests: [row()] } })
  for (const action of [
    { id: '../studio-key', revision: 1, status: 'played' },
    { id, revision: 1, status: 'archived' },
    { id, revision: 1, status: 'played', url: '/api/admin/studio-key' },
    { id, revision: 1, status: 'queued', csrf: true },
  ]) assert.deepEqual(await o.orders.setStatus(action), { ok: false, code: 'invalid-input' })
  assert.deepEqual(await o.orders.setStatus({ id, revision: 1, status: 'canceled' }),
    { ok: true, value: { request: row({ status: 'canceled', revision: 2 }) } })
  assert.deepEqual(await o.orders.setStatus({ id, revision: 2, status: 'queued' }),
    { ok: true, value: { request: row({ revision: 3 }) } })
  assert.equal(o.logs.filter(x => x.path === loginPath).length, 1)
  assert.equal(o.logs.filter(x => x.method === 'PATCH').length, 2)
})

test('known row revision, rejected vs ambiguous results, and no repeat after ambiguous commit', async () => {
  const o = makeFixture()
  await o.orders.list()
  o.state.patch = 'stale'
  assert.deepEqual(await o.orders.setStatus({ id, revision: 1, status: 'played' }), { ok: false, code: 'stale' })
  assert.deepEqual(await o.orders.setStatus({ id, revision: 1, status: 'played' }), { ok: false, code: 'stale' })
  assert.equal(o.logs.filter(x => x.method === 'PATCH').length, 1)
  await o.orders.list()
  o.state.patch = 'ambiguous'
  assert.deepEqual(await o.orders.setStatus({ id, revision: 1, status: 'played' }), { ok: false, code: 'unknown-outcome' })
  assert.deepEqual(await o.orders.setStatus({ id, revision: 1, status: 'played' }), { ok: false, code: 'stale' })
  assert.equal(o.logs.filter(x => x.method === 'PATCH').length, 2)
  assert.deepEqual(await o.orders.list(), { ok: true, value: { requests: [row({ status: 'played', revision: 2 })] } })
  o.clock(o.time() + 90_000)
  assert.deepEqual(await o.orders.setStatus({ id, revision: 2, status: 'queued' }), { ok: false, code: 'stale' })
  assert.equal(o.logs.filter(x => x.method === 'PATCH').length, 2)
})

test('out-of-scope cookie or server role, revoked delegated session and backoff', async () => {
  const o = makeFixture()
  o.password(true)
  assert.deepEqual(await o.orders.status(), { ok: false, code: 'protocol-error' })
  assert.deepEqual(o.logs, [])
  o.password(false)
  o.state.session = 'password'
  assert.deepEqual(await o.orders.list(), { ok: false, code: 'protocol-error' })
  assert(!o.logs.some(x => x.path === listPath))
  o.state.session = 'revoked'
  assert.deepEqual(await o.orders.status(), { ok: false, code: 'signed-out' })
  assert.equal(o.cookie, null)
  o.state.login = 'rejected'
  assert.deepEqual(await o.orders.list(), { ok: false, code: 'rejected' })
  const after = o.logs.length
  assert.deepEqual(await o.orders.list(), { ok: false, code: 'rejected' })
  assert.equal(o.logs.length, after)
})

test('malformed/duplicate official rows never leak into the trusted renderer', async () => {
  const o = makeFixture()
  o.state.rows = [row(), row()]
  assert.deepEqual(await o.orders.list(), { ok: false, code: 'protocol-error' })
  o.state.rows = [row({ id: second, csrf: 'must not be sent' })]
  assert.deepEqual(await o.orders.list(), { ok: false, code: 'protocol-error' })
  o.state.rows = [row({ title: 'RTL \u202e title', name: '🎧 李' })]
  assert.deepEqual(await o.orders.list(), { ok: true, value: { requests: [row({ title: 'RTL  title', name: '🎧 李' })] } })
})

test('key change aborts its pending write, gates other operations and clears native cookie', async () => {
  const o = makeFixture()
  await o.orders.list()
  let started = () => {}
  const active = new Promise(resolve => { started = resolve })
  o.state.beforeWrite = signal => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(Error('aborted')), { once: true })
    started()
  })
  const old = o.orders.setStatus({ id, revision: 1, status: 'played' })
  await active
  const clearing = o.orders.withCredentialChange(async () => { o.saved(false); return { code: 'removed' } })
  assert.deepEqual(await o.orders.list(), { ok: false, code: 'busy' })
  assert.deepEqual(await old, { ok: false, code: 'unknown-outcome' })
  assert.deepEqual(await clearing, { code: 'removed' })
  assert.equal(o.cookie, null)
  assert.deepEqual(await o.orders.list(), { ok: false, code: 'not-configured' })
  o.orders.close()
  assert.deepEqual(await o.orders.list(), { ok: false, code: 'unavailable' })
  assert.equal(o.logs.filter(x => x.method === 'PATCH').length, 1)
})

test('IPC top frame and exact read/transition operations, transport allowlist owns all methods', async () => {
  const handlers = new Map()
  const ipc = { handle: (name, cb) => handlers.set(name, cb), removeHandler: name => handlers.delete(name) }
  const contents = { mainFrame: { url: local + '/' } }
  const event = { sender: contents, senderFrame: contents.mainFrame }
  const o = makeFixture()
  const off = registerNy27OrdersIpc(ipc, contents, local, o.orders)
  assert.deepEqual([...handlers.keys()], Object.values(channels))
  const outside = { sender: {}, senderFrame: contents.mainFrame }
  assert.deepEqual(handlers.get(channels.list)(outside), { ok: false, code: 'unavailable' })
  assert.deepEqual(handlers.get(channels.list)({ ...event, senderFrame: { url: contents.mainFrame.url } }),
    { ok: false, code: 'unavailable' })
  assert.deepEqual(handlers.get(channels.status)(event, '/api/admin/studio-key'), { ok: false, code: 'unavailable' })
  assert.deepEqual(handlers.get(channels.setStatus)(event, { id, revision: 1, status: 'played' }, 'extra'),
    { ok: false, code: 'invalid-input' })
  assert.deepEqual(o.logs, [])
  assert.equal((await handlers.get(channels.list)(event)).ok, true)
  off()
  assert.equal(handlers.size, 0)
  let guard
  const session = { setPermissionRequestHandler() {}, setPermissionCheckHandler() {}, setDevicePermissionHandler() {},
    setDisplayMediaRequestHandler() {}, on() {}, webRequest: {
      onBeforeRequest(listener) { guard = listener }, onHeadersReceived() {},
    } }
  secureNy27OrdersSession(session, origin)
  for (const [method, path, cancel] of [
    ['GET', sessionPath, false], ['GET', listPath, false], ['PATCH', listPath + '/' + id, true],
    ['POST', loginPath, false], ['POST', logoutPath, false], ['DELETE', listPath + '/' + id, true],
    ['POST', listPath + '/' + id + '/archive', true], ['GET', '/api/admin/studio-key', true],
    ['POST', sessionPath, true], ['GET', listPath + '?x=1', true], ['GET', '/api/requests', true],
  ]) guard({ url: origin + path, method, resourceType: 'xhr' }, result => assert.equal(result.cancel, cancel))
  guard({ url: 'https://fixture.invalid' + listPath, method: 'GET', resourceType: 'xhr' },
    result => assert.equal(result.cancel, true))
  assert.throws(() => secureNy27OrdersSession(session, 'https://ny27.example.invalid'), /Unsupported/)
})
