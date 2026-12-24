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
  let book, loading, session, busy = false

  // `session` is the account in the window. The one who plays the set is chosen
  // apart from it, so a friend can play while the owner stays signed in.
  async function open() {
    book ??= await (loading ??= store.load().then(saved =>
      // Every launch starts with nothing going to the site (owner's request
      // 2026-12-24): what plays, the light and the sound are turned on by hand.
      ({ ...saved, share: false, stageLight: false, stageSound: false })))
    session = find(book.active)
  }
  const find = login => book.list.find(row => row.login === login) ?? null
  async function save(change) {
    book = { ...book, ...change }
    if (!find(book.player)) book.player = book.active ?? book.list[0]?.login ?? null
    session = find(book.active)
    await store.save(book)
  }
  const keep = (login, change) => save({ list: book.list.map(row => row.login === login ? { ...row, ...change } : row) })
  async function forget(login) {
    if (!find(login)) return
    await store.undo.drop(login)
    await save({ list: book.list.filter(row => row.login !== login), ...(book.active === login ? { active: null } : {}) })
  }
  const accounts = () => book.list.map(row => ({ login: row.login, nick: row.profile?.nick || row.login, avatar: row.profile?.avatar ?? '',
    record: row.record !== false, active: row.login === book.active, player: row.login === book.player, light: row.login === book.light }))
  // Kept in the sealed file of this computer, never synced with the account.
  const sharing = () => book.share !== false
  // The real DMX frames to the NY27 stage: off until the owner turns it on.
  const staging = () => book.stageLight === true
  const sounding = () => book.stageSound === true
  const current = async () => {
    await open()
    if (!session) throw fail('signed-out')
    return session
  }
  const dataKey = () => Buffer.from(session.key, 'base64url')
  async function admit(login, reply, key) {
    if (!await store.available()) throw fail('storage')
    await open()
    const old = find(login)
    const row = { login, token: reply.token, key: key.toString('base64url'), base: '', profile: reply.profile, record: reply.profile.record !== false }
    await save({ active: login, list: [...book.list.filter(one => one !== old), row] })
    if (old && old.token !== row.token) await remote('POST', '/logout', {}, old.token).catch(() => {})
  }
  async function callAs({ login, token }, method, path, body) {
    try { return await remote(method, path, body, token) } catch (error) {
      if (error.code === 'signed-out' && find(login)?.token === token) await forget(login)
      throw error
    }
  }
  const call = async (method, path, body) => callAs(await current(), method, path, body)
  // The recording switch is also needed while the server cannot be reached.
  async function keepProfile(profile) {
    const row = find(profile.login), record = profile.record !== false
    if (row && ((row.record ?? true) !== record || JSON.stringify(row.profile) !== JSON.stringify(profile))) await keep(row.login, { record, profile })
    return profile
  }
  const remember = base => keep(session.login, { base })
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
    const row = session, { login, base } = row
    const local = { signedIn: true, login, undo: await store.undo.info(login), sshLocked: await ssh.waiting(), base }
    const me = await callAs(row, 'GET', '/me')
    await keepProfile(me.profile)
    return { ...local, ...me, accounts: accounts(), share: sharing(), stageLight: staging(), stageSound: sounding() }
  }
  const loginName = value => word(value, 1, 64, 'invalid-login').trim().toLowerCase()

  const ops = {
    async state() {
      await open()
      if (!session) return { signedIn: false, available: await store.available(), accounts: accounts(), share: sharing(), stageLight: staging(), stageSound: sounding() }
      try { return await overview() } catch (error) {
        if (!session) return { signedIn: false, available: true, accounts: accounts() }
        const { login, base, profile } = session
        return { signedIn: true, login, profile, devices: [], snapshots: [], accounts: accounts(), share: sharing(), stageLight: staging(), stageSound: sounding(),
          undo: await store.undo.info(login), sshLocked: await ssh.waiting(), base, offline: error.code }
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
      if (session) await forget(session.login)
      return {}
    },
    // Nothing is loaded from the cloud here. The settings on this computer stay,
    // and the first upload to the other account asks before replacing its version.
    async switch({ login }) {
      await open()
      if (!find(login)) throw fail('signed-out')
      if (login !== book.active) await save({ active: login, list: book.list.map(row => row.login === login ? { ...row, base: '' } : row) })
      return {}
    },
    async player({ login }) {
      await open()
      if (!find(login)) throw fail('signed-out')
      if (login !== book.player) { await save({ player: login }); handle.playerChanged?.() }
      return { accounts: accounts() }
    },
    // Who runs the light. Nobody until marked; a second click takes the mark off.
    async light({ login }) {
      await open()
      if (!find(login)) throw fail('signed-out')
      await save({ light: login === book.light ? null : login })
      return { accounts: accounts() }
    },
    // This computer alone: with two Studios at once only one tells the site.
    async share({ on }) {
      await open()
      if (typeof on !== 'boolean') throw fail('failed')
      if (on !== sharing()) { await save({ share: on }); handle.playerChanged?.() }
      return { share: sharing() }
    },
    async stageLight({ on }) {
      await open()
      if (typeof on !== 'boolean') throw fail('failed')
      if (on !== staging()) await save({ stageLight: on })
      return { stageLight: staging() }
    },
    async stageSound({ on }) {
      await open()
      if (typeof on !== 'boolean') throw fail('failed')
      if (on !== sounding()) await save({ stageSound: on })
      return { stageSound: sounding() }
    },
    // The party's sound for the NY27 stage, encoded in the window: it goes out
    // only while the switch is on, under the light's account (else the player's).
    async stageSoundSend(body) {
      await open()
      if (!sharing() || !sounding()) return { off: true }
      const row = find(book.light) ?? find(book.player)
      if (!row || row.record === false) return { off: true }
      return { off: false, ...await callAs(row, 'POST', '/stage/sound', body) }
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
      await store.undo.write(session.login, await crypto.sealDocument(dataKey(), await document.collect(input)))
      const result = await document.apply(next)
      await remember(id)
      return result
    },
    async undo(input) {
      await current()
      const sealed = await store.undo.read(session.login)
      if (!sealed) throw fail('no-snapshot')
      const previous = await crypto.openDocument(dataKey(), sealed).catch(() => { throw fail('damaged') })
      const now = await document.collect(input)
      const result = await document.apply(previous)
      await store.undo.write(session.login, await crypto.sealDocument(dataKey(), now))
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
  // Whose plays these are (null: that account does not record), and whether
  // they may leave this computer now.
  handle.playing = async () => {
    await open()
    const row = find(book.player)
    return { login: row && row.record !== false ? row.login : null, on: sharing() }
  }
  handle.recording = async () => {
    await open()
    const row = sharing() ? find(book.player) : null
    return row && row.record !== false ? row.login : null
  }
  // Who sends the stage light: the account marked for the light, else the player.
  handle.stageLighting = async () => {
    await open()
    if (!sharing() || !staging()) return null
    const row = find(book.light) ?? find(book.player)
    return row && row.record !== false ? row.login : null
  }
  handle.lighting = async () => {
    await open()
    return sharing() ? find(book.light)?.login ?? null : null
  }
  const owner = async login => {
    await open()
    const row = find(login)
    if (!row) throw fail('signed-out')
    return row
  }
  handle.sendPlays = async (login, plays) => {
    try { await callAs(await owner(login), 'POST', '/plays', { plays }) } catch (error) {
      // Switched off on another computer: these rows are not wanted.
      if (error.code !== 'recording-off') throw error
      if (find(login)) await keep(login, { record: false })
    }
  }
  handle.sendLive = async (login, live) => {
    await callAs(await owner(login), 'POST', '/live', { live })
  }
  handle.sendLight = async (login, on) => { await callAs(await owner(login), 'POST', '/light', { on }) }
  handle.sendPanel = async (login, body, asset = false) => callAs(await owner(login), 'POST', asset ? '/panel/asset' : '/panel', body)
  handle.sendStageLight = async (login, body) => callAs(await owner(login), 'POST', '/stage/light', body)
  handle.sendCover = async (login, body) => callAs(await owner(login), 'POST', '/covers', body)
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
