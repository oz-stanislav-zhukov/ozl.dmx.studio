'use strict'

const os = require('node:os')
const crypto = require('./studio-account-crypto.cjs')
const { isStudioAdminFrame } = require('./ny27-admin-access.cjs')

const channel = 'studio-account:call'
const fail = code => Object.assign(Error(code), { code })
const word = (value, min, max, code) => {
  if (typeof value !== 'string' || value.length < min || value.length > max) throw fail(code)
  return value
}

function createStudioAccount({ store, remote, document, ssh, device = os.hostname().replace(/\.local$/i, '').slice(0, 60) || 'Studio' }) {
  let session, profileCache, busy = false

  const current = async () => {
    session ??= await store.load()
    if (!session) throw fail('signed-out')
    return session
  }
  const dataKey = () => Buffer.from(session.key, 'base64url')
  async function admit(login, reply, key) {
    if (!await store.available()) throw fail('storage')
    session = { login, token: reply.token, key: key.toString('base64url'), base: '' }
    profileCache = reply.profile
    await store.save(session)
  }
  async function call(method, path, body) {
    const { token } = await current()
    try { return await remote(method, path, body, token) } catch (error) {
      if (error.code === 'signed-out') { session = null; profileCache = undefined; await store.clear() }
      throw error
    }
  }
  // The recording switch is also needed while the server cannot be reached.
  async function keepProfile(profile) {
    profileCache = profile
    const record = profile.record !== false
    if (session && (session.record ?? true) !== record) { session = { ...session, record }; await store.save(session) }
    return profile
  }
  async function remember(base) { session = { ...session, base }; await store.save(session) }
  async function fetchDocument(id) {
    const row = await call('GET', '/snapshots/' + id)
    try { return await crypto.openDocument(dataKey(), row.data) } catch { throw fail('damaged') }
  }
  async function newCredentials(password, key) {
    const salt = crypto.newSalt(), own = await crypto.fromPassword(word(password, 8, 200, 'short-password'), salt)
    return { salt, auth: own.auth, wrapped: crypto.wrapKey(own.kek, key) }
  }
  async function proof(login, password) {
    const { salt } = await remote('POST', '/salt', { login })
    return crypto.fromPassword(word(password, 1, 200, 'wrong-password'), salt)
  }
  async function overview() {
    const local = { signedIn: true, login: session.login, undo: await store.undo.info(), sshLocked: await ssh.waiting(), base: session.base }
    const me = await call('GET', '/me')
    await keepProfile(me.profile)
    return { ...local, ...me }
  }
  const loginName = value => word(value, 1, 64, 'invalid-login').trim().toLowerCase()

  const ops = {
    async state() {
      session ??= await store.load()
      if (!session) return { signedIn: false, available: await store.available() }
      try { return await overview() } catch (error) {
        if (error.code === 'signed-out') return { signedIn: false, available: true }
        return { signedIn: true, login: session.login, profile: profileCache, devices: [], snapshots: [],
          undo: await store.undo.info(), sshLocked: await ssh.waiting(), base: session.base, offline: error.code }
      }
    },
    async register({ login, password, invite }) {
      if (!await store.available()) throw fail('storage')
      const name = loginName(login), key = crypto.newKey(), recovery = crypto.newRecovery(), spare = crypto.fromRecovery(recovery)
      const reply = await remote('POST', '/register', { login: name, invite: word(invite, 1, 60, 'invite'), device,
        ...await newCredentials(password, key), recoveryAuth: spare.auth, recoveryWrapped: crypto.wrapKey(spare.kek, key) })
      await admit(name, reply, key)
      return { recovery }
    },
    async login({ login, password }) {
      if (!await store.available()) throw fail('storage')
      const name = loginName(login), own = await proof(name, password)
      const reply = await remote('POST', '/login', { login: name, auth: own.auth, device })
      await admit(name, reply, crypto.unwrapKey(own.kek, reply.wrapped))
      return {}
    },
    async recover({ login, recovery, password }) {
      if (!await store.available()) throw fail('storage')
      const name = loginName(login), spare = crypto.fromRecovery(word(recovery, 1, 80, 'wrong-recovery'))
      word(password, 8, 200, 'short-password')
      const { wrapped } = await remote('POST', '/recover', { login: name, recoveryAuth: spare.auth })
      const key = crypto.unwrapKey(spare.kek, wrapped)
      await admit(name, await remote('POST', '/recover', { login: name, recoveryAuth: spare.auth, device,
        ...await newCredentials(password, key) }), key)
      return {}
    },
    async password({ old, password }) {
      const { login } = await current(), own = await proof(login, old)
      await call('POST', '/password', { oldAuth: own.auth, ...await newCredentials(password, dataKey()) })
      return {}
    },
    async profile(body) { return { profile: await keepProfile((await call('PATCH', '/me', body)).profile) } },
    async activity() { await current(); return call('GET', '/activity') },
    async plays({ before }) { await current(); return call('GET', '/plays?before=' + encodeURIComponent(word(before, 3, 40, 'failed'))) },
    async dropDevice({ id }) { await call('DELETE', '/devices/' + word(id, 36, 36, 'device')); return {} },
    async logout() {
      await call('POST', '/logout', {}).catch(error => { if (error.code !== 'signed-out') throw error })
      session = null
      profileCache = undefined
      await store.clear()
      return {}
    },
    async upload({ force, ...input }) {
      await current()
      let next = await document.collect(input)
      const { snapshots } = await call('GET', '/me'), latest = snapshots[0]
      if (latest && force !== true && latest.id !== session.base) return { conflict: latest }
      if (latest && !document.complete(next)) next = document.carry(next, await fetchDocument(latest.id))
      try {
        const reply = await call('POST', '/snapshots', { base: latest?.id ?? '', data: await crypto.sealDocument(dataKey(), next) })
        await remember(reply.snapshots[0].id)
        return { snapshots: reply.snapshots, parts: { show: !!next.show, ssh: !!next.keys.ssh, ny27: !!(next.keys.admin || next.keys.publisher) } }
      } catch (error) {
        if (error.code === 'newer') return { conflict: error.details.latest }
        throw error
      }
    },
    async download({ id, ...input }) {
      await current()
      const next = await fetchDocument(word(id, 36, 36, 'no-snapshot'))
      await store.undo.write(await crypto.sealDocument(dataKey(), await document.collect(input)))
      const result = await document.apply(next)
      await remember(id)
      return result
    },
    async undo(input) {
      await current()
      const sealed = await store.undo.read()
      if (!sealed) throw fail('no-snapshot')
      const previous = await crypto.openDocument(dataKey(), sealed).catch(() => { throw fail('damaged') })
      const now = await document.collect(input)
      const result = await document.apply(previous)
      await store.undo.write(await crypto.sealDocument(dataKey(), now))
      return result
    },
    async unlockSsh({ passphrase }) {
      if (!await ssh.unlock(word(passphrase, 1, 500, 'wrong-passphrase'))) throw fail('wrong-passphrase')
      return {}
    },
  }

  const reading = new Set(['state', 'activity', 'plays'])

  async function handle(op, data) {
    if (!Object.hasOwn(ops, op) || !data || typeof data !== 'object' || Array.isArray(data)) return { ok: false, code: 'unavailable' }
    if (!reading.has(op)) {
      if (busy) return { ok: false, code: 'busy' }
      busy = true
    }
    try {
      return { ok: true, ...await ops[op](data) }
    } catch (error) {
      return { ok: false, code: typeof error.code === 'string' && /^[a-z0-9-]{2,40}$/.test(error.code) ? error.code : 'failed' }
    } finally { if (!reading.has(op)) busy = false }
  }
  // For the delivery of plays in the main process, never for the window.
  handle.recording = async () => {
    session ??= await store.load()
    return session && session.record !== false ? session.login : null
  }
  handle.sendPlays = async (login, plays) => {
    if ((await current()).login !== login) throw fail('signed-out')
    try { await call('POST', '/plays', { plays }) } catch (error) {
      // Switched off on another computer: these rows are not wanted.
      if (error.code !== 'recording-off') throw error
      if (session) { session = { ...session, record: false }; await store.save(session) }
    }
  }
  handle.sendLive = async (login, live) => {
    if ((await current()).login !== login) throw fail('signed-out')
    await call('POST', '/live', { live })
  }
  return handle
}

function registerStudioAccountIpc(ipc, contents, origin, handle, closing = () => false) {
  ipc.handle(channel, (event, op, data, ...rest) => {
    if (closing() || !isStudioAdminFrame(event, contents, origin) || typeof op !== 'string' || rest.length) throw Error('Unavailable.')
    return handle(op, data)
  })
  return () => ipc.removeHandler(channel)
}

module.exports = { createStudioAccount, registerStudioAccountIpc, channel }
