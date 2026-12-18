'use strict'

const { NY27_ORIGIN } = require('./ny27.cjs')
const { validNy27AdminKey } = require('./ny27-admin-vault.cjs')

const channels = Object.freeze({
  get: 'ny27-admin-key:get',
  save: 'ny27-admin-key:save',
  clear: 'ny27-admin-key:clear',
})
const cookieName = '__Host-ny27_studio_session'
const loginPath = '/api/admin/studio-session'
const logoutPath = loginPath + '/logout'
const timeoutMs = 3500

function isStudioAdminFrame(event, contents, localOrigin) {
  return !!event && typeof localOrigin === 'string' && event.sender === contents && !!event.senderFrame &&
    event.senderFrame === contents.mainFrame && event.senderFrame.url === localOrigin + '/'
}

function registerNy27AdminIpc(ipc, contents, localOrigin, admin, lifecycle = {}) {
  const trusted = event => lifecycle.closing?.() !== true && isStudioAdminFrame(event, contents, localOrigin)
  ipc.handle(channels.get, (event, ...args) => {
    if (!trusted(event) || args.length) throw Error('Unavailable.')
    return admin.get()
  })
  ipc.handle(channels.save, async (event, ...args) => {
    if (!trusted(event) || args.length !== 1 || !validNy27AdminKey(args[0])) throw Error('Unavailable.')
    const result = await admin.save(args[0])
    if (result.code === 'signed-in') lifecycle.signedIn?.()
    return result
  })
  ipc.handle(channels.clear, async (event, ...args) => {
    if (!trusted(event) || args.length) throw Error('Unavailable.')
    const result = await admin.clear()
    if (result.code !== 'busy') lifecycle.cleared?.()
    return result
  })
  return () => { for (const channel of Object.values(channels)) ipc.removeHandler(channel) }
}

async function smallBody(response) {
  if (!response.body || !/^(application\/json)(?:;|$)/i.test(response.headers.get('Content-Type') ?? '')) return null
  const stream = response.body.getReader()
  const bytes = new Uint8Array(512)
  let size = 0
  try {
    while (true) {
      const chunk = await stream.read()
      if (chunk.done) break
      if (size + chunk.value.length > bytes.length) return null
      bytes.set(chunk.value, size)
      size += chunk.value.length
    }
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, size)))
  } catch {
    return null
  } finally {
    stream.cancel().catch(() => {})
  }
}

function pinnedResponse(response, endpoint) {
  // Pinned Electron's Session.fetch returns no Response.url for native requests.
  // The only permitted initial URL is fixed below and redirect:'error' is
  // mandatory. Reject a nonempty conflicting URL or any redirect report.
  return response.redirected === false && (response.url === '' || response.url === endpoint)
}

function createNy27AdminSession(isolated, serverOrigin = NY27_ORIGIN) {
  // The optional loopback origin exists for a direct, local TLS fixture. App
  // code never passes it and no IPC, configuration or UI can set the origin.
  if (serverOrigin !== NY27_ORIGIN && !/^https:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(serverOrigin)) {
    throw Error('Unsupported NY27 admin origin.')
  }
  const domain = new URL(serverOrigin).hostname
  const login = serverOrigin + loginPath
  const logout = serverOrigin + logoutPath
  const matchingCookies = () => isolated.cookies.get({ name: cookieName, url: login })
  const isUsableCookie = cookie => !!cookie && cookie.name === cookieName && cookie.domain === domain &&
    cookie.path === '/' && cookie.hostOnly === true && cookie.secure === true && cookie.httpOnly === true &&
    cookie.sameSite === 'strict' && typeof cookie.value === 'string' && cookie.value.length > 0 &&
    cookie.value.length <= 512 && typeof cookie.expirationDate === 'number' &&
    cookie.expirationDate > Date.now() / 1000
  async function hasSession() {
    const cookies = await matchingCookies()
    return cookies.length === 1 && isUsableCookie(cookies[0])
  }
  async function post(address, key) {
    const headers = { 'Content-Type': 'application/json', Accept: 'application/json', Origin: serverOrigin }
    if (key) headers.Authorization = 'Bearer ' + key
    return isolated.fetch(address, {
      method: 'POST', headers, body: '{}', credentials: 'include', cache: 'no-store',
      redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
    })
  }
  async function dropCookie() {
    await isolated.cookies.remove(login, cookieName)
    return (await matchingCookies()).length === 0
  }
  async function signIn(key) {
    if (!validNy27AdminKey(key)) return 'invalid-key'
    let code = 'unavailable'
    let before
    try {
      before = await matchingCookies()
      const response = await post(login, key)
      if (!pinnedResponse(response, login)) {
        code = 'protocol-error'
      } else if (response.status === 200) {
        const body = await smallBody(response)
        const cookies = await matchingCookies()
        if (body && Object.keys(body).length === 2 && body.ok === true && body.scope === 'orders' &&
            cookies.length === 1 && isUsableCookie(cookies[0]) &&
            !before.some(cookie => cookie.value === cookies[0].value)) return 'signed-in'
        code = 'protocol-error'
      } else if (response.status === 401) code = 'rejected'
      else if (response.status === 404 || response.status === 503) code = 'service-disabled'
      else if (response.status === 429) code = 'rate-limited'
      else code = 'protocol-error'
      if (response.body && !response.body.locked) response.body.cancel().catch(() => {})
    } catch {}
    if (before) {
      try {
        // A failed response must not leave a newly issued Studio cookie usable.
        const cookies = await matchingCookies()
        if (cookies.some(cookie => !before.some(old => old.value === cookie.value)) && !(await dropCookie())) {
          code = 'session-error'
        }
      } catch { code = 'session-error' }
    }
    return code
  }
  async function signOut() {
    let remote = true
    try {
      if ((await matchingCookies()).length) {
        const response = await post(logout)
        remote = pinnedResponse(response, logout) && response.status === 204
        response.body?.cancel().catch(() => {})
      }
    } catch { remote = false }
    try {
      if (!(await dropCookie())) return 'session-error'
    } catch { return 'session-error' }
    return remote ? 'removed' : 'removed-local'
  }
  return { hasSession, signIn, signOut }
}

function createNy27AdminAccess(vault, getSession) {
  let state = 'idle'
  let blocked = false
  let pending
  async function report(code = state) {
    let saved = false
    try { saved = await vault.exists() } catch { code = 'storage-error' }
    const available = await vault.available()
    return { saved, available, code }
  }
  function exclusive(action) {
    if (pending) return report('busy')
    const task = Promise.resolve().then(action).catch(() => 'storage-error').then(code => {
      state = code
      return report(code)
    })
    pending = task
    task.finally(() => { if (pending === task) pending = undefined }).catch(() => {})
    return task
  }
  function save(key) {
    if (!validNy27AdminKey(key)) return report('invalid-key')
    return exclusive(async () => {
      if (!(await vault.available())) return 'storage-unavailable'
      const prepared = await vault.prepare(key)
      try {
        const remote = getSession()
        const code = await remote.signIn(key)
        if (code !== 'signed-in') return code
        try { await prepared.commit() } catch {
          await remote.signOut()
          return 'storage-error'
        }
        blocked = false
        return code
      } finally {
        await prepared.discard().catch(() => {})
      }
    })
  }
  function clear() {
    return exclusive(async () => {
      blocked = true
      let cleared = true
      try { await vault.clear() } catch { cleared = false }
      const result = await getSession().signOut()
      return cleared ? result : 'storage-error'
    })
  }
  async function authorizeStored() {
    if (pending) await pending
    if (blocked || !(await vault.available())) return report()
    return exclusive(async () => {
      if (blocked) return state
      const key = await vault.read()
      if (!key) return 'idle'
      const remote = getSession()
      return await remote.hasSession() ? 'signed-in' : remote.signIn(key)
    })
  }
  return { get: () => report(), save, clear, authorizeStored }
}

module.exports = {
  channels, cookieName, loginPath, logoutPath, isStudioAdminFrame, registerNy27AdminIpc,
  createNy27AdminSession, createNy27AdminAccess,
}
