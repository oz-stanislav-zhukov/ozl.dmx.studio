'use strict'

const https = require('node:https')
const { Readable } = require('node:stream')
const { NY27_ORIGIN, secureNy27Session } = require('./ny27.cjs')
const { createNy27AdminAccess, createNy27AdminSession, isStudioAdminFrame,
  cookieName, loginPath, logoutPath } = require('./ny27-admin-access.cjs')
const { validNy27AdminKey } = require('./ny27-admin-vault.cjs')

const ordersPartition = 'ny27-orders-native'
const channels = Object.freeze({ status: 'ny27-orders:status', list: 'ny27-orders:list', setStatus: 'ny27-orders:set-status',
  archive: 'ny27-orders:archive', site: 'ny27-orders:site', setSite: 'ny27-orders:set-site',
  tracks: 'ny27-orders:tracks', setTrack: 'ny27-orders:set-track' })
const sessionPath = '/api/admin/session'
const listPath = '/api/admin/requests'
const tracksPath = '/api/admin/tracks'
const trackActive = ['searching', 'downloading', 'uploading', 'analyzing', 'importing']
const trackStates = [...trackActive, 'found', 'missing', 'done', 'raw', 'saved', 'listed', 'error']
const trackSources = ['', 'library', 'engine', 'vk', 'tidal', 'apple']
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const statusNames = ['queued', 'played', 'canceled']
const transitions = { queued: ['played', 'canceled'], played: ['queued'], canceled: ['queued'] }
const readLimit = 1 << 20 // R10 emits at most 500 bounded orders.
const deadline = 3500
const maxAge = 90_000
const fail = code => ({ ok: false, code })
const ok = value => ({ ok: true, value })

function verifiedOrigin(origin) {
  // Only tests may explicitly pass an origin, and only disposable local TLS.
  if (origin === NY27_ORIGIN) return origin
  if (/^https:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(origin) && Number(new URL(origin).port) <= 65535) return origin
  throw Error('Unsupported NY27 orders origin.')
}

function isRecord(value, keys) {
  return !!value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key))
}

function orderID(value) { return typeof value === 'string' && idPattern.test(value) }
function revision(value) { return Number.isSafeInteger(value) && value > 0 }

function orderText(value, max) {
  if (typeof value !== 'string' || !value || value.length > max * 2 || Array.from(value).length > max ||
      /[\u0000-\u001f\u007f-\u009f]/u.test(value)) return null
  // Ordinary RTL letters and emoji joiners are kept; direction overrides
  // from public requests must not reorder the Studio's labels.
  return value.replace(/[\u202a-\u202e\u2066-\u2069]/gu, '').trim() || '—'
}

function orderRow(raw) {
  if (!isRecord(raw, ['id', 'title', 'artist', 'name', 'status', 'createdAt', 'revision']) ||
      !orderID(raw.id) || !statusNames.includes(raw.status) || !revision(raw.revision) ||
      !Number.isSafeInteger(raw.createdAt) || raw.createdAt < 1 || raw.createdAt > 8.64e15) return null
  const title = orderText(raw.title, 160), artist = orderText(raw.artist, 120), name = orderText(raw.name, 80)
  if (title === null || artist === null || name === null) return null
  return { id: raw.id, title, artist, name, status: raw.status, createdAt: raw.createdAt, revision: raw.revision }
}

function validAction(raw) {
  return isRecord(raw, ['id', 'revision', 'status']) && orderID(raw.id) && revision(raw.revision) &&
    statusNames.includes(raw.status)
}

function validArchive(raw) {
  return isRecord(raw, ['id', 'revision']) && orderID(raw.id) && revision(raw.revision)
}

// Which Studio holds a track is told to the page only as "mine" or not.
function trackRow(raw, device) {
  if (!isRecord(raw, ['id', 'device', 'state', 'progress', 'source', 'label', 'updatedAt', 'expired']) || !orderID(raw.id) ||
      !trackStates.includes(raw.state) || !trackSources.includes(raw.source) || typeof raw.label !== 'string' ||
      raw.label.length > 480 || !Number.isFinite(raw.progress)) return null
  return { id: raw.id, state: raw.state, progress: raw.progress, source: raw.source, label: raw.label,
    mine: raw.device === device, expired: raw.expired === true }
}

// Site switches (owner's request 2026-12-21): the broadcast page and the orders.
function validSite(raw) {
  return isRecord(raw, ['stream', 'orders']) && typeof raw.stream === 'boolean' && typeof raw.orders === 'boolean'
}
function validTrack(raw) {
  return isRecord(raw, ['id', 'state', 'progress', 'source', 'label', 'force']) && orderID(raw.id) &&
    (raw.state === 'none' || trackStates.includes(raw.state)) && Number.isFinite(raw.progress) &&
    raw.progress >= 0 && raw.progress <= 1 && trackSources.includes(raw.source) && typeof raw.label === 'string' &&
    raw.label.length <= 240 && !/[\u0000-\u001f\u007f-\u009f]/u.test(raw.label) && typeof raw.force === 'boolean'
}

function fixedOrdersRequest(path, method) {
  return method === 'GET' && [sessionPath, listPath, tracksPath, '/api/site'].includes(path) ||
    method === 'POST' && [loginPath, logoutPath].includes(path)
}

function secureNy27OrdersSession(isolated, origin = NY27_ORIGIN) {
  verifiedOrigin(origin)
  secureNy27Session(isolated, origin)
  // Keep the common permission/download protections, further narrowing its
  // request hook. No BrowserWindow ever uses this in-memory partition.
  isolated.webRequest.onBeforeRequest((request, callback) => {
    const path = request.url.startsWith(origin + '/') ? request.url.slice(origin.length) : ''
    callback({ cancel: request.resourceType === 'subFrame' || !fixedOrdersRequest(path, request.method) })
  })
}

async function bodyJSON(response, max) {
  const type = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase()
  const size = response.headers.get('content-length')
  if (type !== 'application/json' || !response.body || size && (!/^\d+$/.test(size) || Number(size) > max)) return null
  const reader = response.body.getReader()
  let seen = 0
  const chunks = []
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      seen += value.byteLength
      if (seen > max) return null
      chunks.push(value)
    }
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, seen)))
  } catch {
    return null
  } finally {
    void reader.cancel().catch(() => {})
  }
}

function discard(response) {
  if (response.body && !response.body.locked) void response.body.cancel().catch(() => {})
}

function sendPatchOnce(address, options) {
  return sendOnce('PATCH', address, options)
}

function sendOnce(method, address, options) {
  // Chromium Session.fetch can replay PATCH after an empty response even if
  // the server committed. The Node HTTPS client makes one fresh connection,
  // with no redirects, connection reuse, or automatic application replay.
  return new Promise((resolve, reject) => {
    const { body, headers, signal, ca } = options
    const req = https.request(address, {
      method, agent: false, headers, signal, rejectUnauthorized: true,
      maxHeaderSize: 16 << 10, ...(ca ? { ca } : {}),
    }, response => {
      const exposedHeaders = new Headers()
      for (const name of ['content-type', 'content-length']) {
        if (typeof response.headers[name] === 'string') exposedHeaders.set(name, response.headers[name])
      }
      resolve({ status: response.statusCode, headers: exposedHeaders, body: Readable.toWeb(response) })
    })
    req.once('error', reject)
    req.end(body)
  })
}

function createNy27Orders(vault, getIsolatedSession, origin = NY27_ORIGIN, now = () => performance.now(), fixture, device = require('node:crypto').randomUUID()) {
  verifiedOrigin(origin)
  if (fixture && origin === NY27_ORIGIN) throw Error('Local test transport cannot address NY27.')
  const sendPatch = fixture?.sendPatch ?? sendPatchOnce
  // Archive is the site's real delete (POST …/archive, 204), sent the same single-shot way.
  const sendPost = fixture?.sendPost ?? ((address, options) => sendOnce('POST', address, options))
  let dedicated, job, changing = false, closed = false, partitionBlocked = false
  let rows = new Map(), readAt = -Infinity
  let backoff = null

  function forgetRows() { rows = new Map(); readAt = -Infinity }

  function context() {
    if (!dedicated) {
      const isolated = getIsolatedSession()
      const authSession = createNy27AdminSession(isolated, origin)
      dedicated = { isolated, authSession, access: createNy27AdminAccess(vault, () => authSession) }
    }
    return dedicated
  }

  async function read(part, path, task) {
    if (!fixedOrdersRequest(path, 'GET')) throw Error('Unsupported request.')
    const signal = AbortSignal.any([task.abort.signal, AbortSignal.timeout(deadline)])
    signal.throwIfAborted()
    const address = origin + path
    const response = await part.isolated.fetch(address, {
      method: 'GET', headers: { Accept: 'application/json' },
      redirect: 'error', credentials: 'include', cache: 'no-store', signal,
    })
    if (response.redirected !== false || response.url && response.url !== address) {
      discard(response)
      throw Error('Unconfirmed response.')
    }
    return response
  }

  async function write(part, action, csrf, task, kind) {
    const archive = kind === 'archive', track = kind === 'setTrack', siteSet = kind === 'setSite'
    if (!(siteSet ? validSite(action) : track ? validTrack(action) : archive ? validArchive(action) : validAction(action)) || !validNy27AdminKey(csrf)) {
      throw Error('Missing orders authorization.')
    }
    const cookies = await part.isolated.cookies.get({ url: origin + sessionPath, name: cookieName })
    const cookie = cookies[0]
    if (cookies.length !== 1 || cookie.name !== cookieName || cookie.domain !== new URL(origin).hostname ||
        cookie.path !== '/' || cookie.secure !== true || cookie.httpOnly !== true || cookie.hostOnly !== true ||
        cookie.sameSite !== 'strict' || !validNy27AdminKey(cookie.value) ||
        !(cookie.expirationDate > Date.now() / 1000)) return null
    const signal = AbortSignal.any([task.abort.signal, AbortSignal.timeout(deadline)])
    signal.throwIfAborted()
    const { id: _id, ...progress } = action
    const body = JSON.stringify(track ? { device, ...progress } : archive ? { revision: action.revision, confirm: true }
      : { revision: action.revision, status: action.status })
    const headers = { Origin: origin, Accept: 'application/json', 'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(body), 'X-NY27-CSRF': csrf, Cookie: cookieName + '=' + cookie.value }
    task.sent = true
    if (siteSet) return sendPost(origin + '/api/admin/site', { body: JSON.stringify({ stream: action.stream, orders: action.orders }), headers: { ...headers, 'Content-Length': Buffer.byteLength(JSON.stringify({ stream: action.stream, orders: action.orders })) }, signal, ca: fixture?.ca })
    if (track) return sendPost(origin + listPath + '/' + action.id + '/track', { body, headers, signal, ca: fixture?.ca })
    return archive
      ? sendPost(origin + listPath + '/' + action.id + '/archive', { body, headers, signal, ca: fixture?.ca })
      : sendPatch(origin + listPath + '/' + action.id, { body, headers, signal, ca: fixture?.ca })
  }

  async function dropLocal(part) {
    try {
      await part.isolated.cookies.remove(origin + loginPath, cookieName)
      const cookies = await part.isolated.cookies.get({ url: origin + loginPath, name: cookieName })
      if (cookies.length === 0) return
    } catch {}
    partitionBlocked = true
  }

  async function authorize(task) {
    if (partitionBlocked) return fail('protocol-error')
    if (!(await vault.available())) return fail('storage-unavailable')
    let saved
    try { saved = await vault.exists() } catch { return fail('storage-error') }
    if (!saved) return fail('not-configured')
    task.abort.signal.throwIfAborted()
    const part = context()
    const cookies = await part.isolated.cookies.get({ url: origin + sessionPath })
    if (cookies.some(cookie => cookie.name === 'ny27_admin')) return fail('protocol-error')
    if (!(await part.authSession.hasSession())) {
      if (backoff && now() < backoff.until) return fail(backoff.code)
      task.abort.signal.throwIfAborted()
      const result = await part.access.authorizeStored()
      if (result.code !== 'signed-in') {
        const allowed = ['rejected', 'service-disabled', 'rate-limited', 'storage-error', 'storage-unavailable',
          'busy', 'unavailable', 'protocol-error']
        const code = allowed.includes(result.code) ? result.code : result.saved ? 'protocol-error' : 'not-configured'
        backoff = { code, until: now() + 30_000 }
        return fail(code)
      }
      backoff = null
    }
    const response = await read(part, sessionPath, task)
    if (response.status !== 200) {
      discard(response)
      if (response.status === 401) { await dropLocal(part); return fail('signed-out') }
      if (response.status === 404 || response.status === 503) return fail('service-disabled')
      return fail(response.status === 429 ? 'rate-limited' : 'unavailable')
    }
    const value = await bodyJSON(response, 4096)
    if (isRecord(value, ['configured', 'authenticated']) && typeof value.configured === 'boolean' &&
        value.authenticated === false) {
      await dropLocal(part)
      return fail('signed-out')
    }
    if (!isRecord(value, ['configured', 'authenticated', 'csrf', 'authMethod', 'scope']) ||
        typeof value.configured !== 'boolean' || value.authenticated !== true || value.authMethod !== 'studio' ||
        value.scope !== 'orders' || !validNy27AdminKey(value.csrf)) return fail('protocol-error')
    return { ok: true, part, csrf: value.csrf } // CSRF never becomes a renderer result.
  }

  async function run(kind, action, task) {
    if (kind === 'setStatus' || kind === 'archive') {
      const known = rows.get(action.id)
      if (!known || readAt + maxAge <= now() || known.revision !== action.revision) return fail('stale')
      if (kind === 'setStatus' && !transitions[known.status].includes(action.status)) return fail('transition')
    }
    const authorization = await authorize(task)
    if (!authorization.ok) {
      forgetRows()
      return authorization
    }
    const { part, csrf } = authorization
    if (kind === 'status') return ok({ authenticated: true })
    if (kind === 'list') {
      const response = await read(part, listPath, task)
      if (response.status !== 200) {
        discard(response)
        forgetRows()
        if (response.status === 401 || response.status === 403) { await dropLocal(part); return fail('signed-out') }
        if (response.status === 404 || response.status === 503) return fail('service-disabled')
        return fail(response.status === 429 ? 'rate-limited' : 'unavailable')
      }
      const value = await bodyJSON(response, readLimit)
      const projected = isRecord(value, ['requests']) && Array.isArray(value.requests) && value.requests.length <= 500
        ? value.requests.map(orderRow) : null
      if (!projected || projected.some(row => !row)) {
        forgetRows()
        return fail('protocol-error')
      }
      const next = new Map(projected.map(row => [row.id, row]))
      if (next.size !== projected.length) {
        forgetRows()
        return fail('protocol-error')
      }
      rows = next
      readAt = now()
      return ok({ requests: projected })
    }
    if (kind === 'site') {
      const response = await read(part, '/api/site', task)
      if (response.status !== 200) { discard(response); return fail('unavailable') }
      const value = await bodyJSON(response, 4096)
      return validSite(value) ? ok({ stream: value.stream, orders: value.orders }) : fail('protocol-error')
    }
    if (kind === 'tracks') {
      const response = await read(part, tracksPath, task)
      if (response.status !== 200) { discard(response); return fail('unavailable') }
      const value = await bodyJSON(response, readLimit)
      const tracks = isRecord(value, ['tracks']) && Array.isArray(value.tracks) ? value.tracks.map(row => trackRow(row, device)) : null
      return !tracks || tracks.some(row => !row) ? fail('protocol-error') : ok({ tracks })
    }
    const response = await write(part, action, csrf, task, kind)
    if (!response) {
      forgetRows()
      await dropLocal(part)
      return fail('signed-out')
    }
    if (kind === 'archive' && response.status === 204) {
      discard(response)
      rows.delete(action.id)
      return ok({ id: action.id })
    }
    const value = await bodyJSON(response, 4096)
    discard(response)
    if (kind === 'setSite') {
      if (response.status !== 200 || !validSite(value)) return fail(response.status === 401 || response.status === 403 ? 'signed-out' : 'unavailable')
      return ok({ stream: value.stream, orders: value.orders })
    }
    // A track report never touches the order rows, so its failure keeps them.
    if (kind === 'setTrack') {
      if (response.status === 409) return fail('taken')
      if (response.status !== 200) return fail(response.status === 404 ? 'not-found' : 'unavailable')
      const track = isRecord(value, ['track']) && (value.track === null ? null : trackRow(value.track, device))
      return track === false || value.track && !track ? fail('protocol-error') : ok({ track })
    }
    if (kind === 'setStatus' && response.status === 200) {
      const row = isRecord(value, ['request']) && orderRow(value.request)
      if (row && row.id === action.id && row.revision === action.revision + 1 && row.status === action.status) {
        rows.set(row.id, row)
        return ok({ request: row })
      }
    }
    forgetRows()
    if (isRecord(value, ['error'])) {
      if (response.status === 409 && ['stale', 'transition'].includes(value.error)) return fail(value.error)
      if (response.status === 404 && value.error === 'not_found') return fail('not-found')
      if ([401, 403].includes(response.status) && ['login_required', 'csrf', 'origin'].includes(value.error)) {
        await dropLocal(part)
        return fail('signed-out')
      }
    }
    // Even a network or server read error may follow a committed transition.
    // Never retry; the user must refresh authoritative rows first.
    return fail('unknown-outcome')
  }

  function invoke(kind, action) {
    if (closed) return Promise.resolve(fail('unavailable'))
    const track = kind === 'tracks' || kind === 'setTrack'
    // Track reports run in the background: they wait, and nobody is refused because of them.
    if (job && !changing && (track || job.track)) return job.done.then(() => invoke(kind, action))
    if (job || changing) return Promise.resolve(fail('busy'))
    const task = { abort: new AbortController(), sent: false, done: null, track }
    job = task
    task.done = Promise.resolve().then(() => run(kind, action, task))
      .then(result => task.abort.signal.aborted ? fail(task.sent ? 'unknown-outcome' : 'unavailable') : result)
      .catch(() => { forgetRows(); return fail(task.sent ? 'unknown-outcome' : 'unavailable') })
      .finally(() => { if (job === task) job = undefined })
    return task.done
  }

  async function withCredentialChange(change) {
    if (changing || closed) return null
    changing = true
    const active = job
    active?.abort.abort()
    forgetRows()
    backoff = null
    try {
      // A sign-in started before the change may still have received a cookie.
      // Drain it before revoking/forgetting the old native partition's cookie.
      await active?.done
      const part = dedicated
      const revoke = part?.authSession.signOut().then(code => { partitionBlocked = code === 'session-error' })
        .catch(() => { partitionBlocked = true })
      try { return await change() } finally { await revoke }
    } finally {
      forgetRows()
      changing = false
    }
  }

  function close() {
    closed = true
    job?.abort.abort()
    forgetRows()
  }

  return { status: () => invoke('status'), list: () => invoke('list'),
    setStatus: action => validAction(action) ? invoke('setStatus', action) : Promise.resolve(fail('invalid-input')),
    tracks: () => invoke('tracks'),
    site: () => invoke('site'),
    setSite: action => validSite(action) ? invoke('setSite', action) : Promise.resolve(fail('invalid-input')),
    setTrack: action => validTrack(action) ? invoke('setTrack', action) : Promise.resolve(fail('invalid-input')),
    archive: action => validArchive(action) ? invoke('archive', action) : Promise.resolve(fail('invalid-input')),
    withCredentialChange, close }
}

function registerNy27OrdersIpc(ipc, contents, localOrigin, orders, closing = () => false) {
  const trusted = event => !closing() && isStudioAdminFrame(event, contents, localOrigin)
  ipc.handle(channels.status, (event, ...args) => trusted(event) && !args.length ? orders.status() : fail('unavailable'))
  ipc.handle(channels.list, (event, ...args) => trusted(event) && !args.length ? orders.list() : fail('unavailable'))
  ipc.handle(channels.setStatus, (event, ...args) => {
    if (!trusted(event)) return fail('unavailable')
    return args.length === 1 && validAction(args[0]) ? orders.setStatus(args[0]) : fail('invalid-input')
  })
  ipc.handle(channels.archive, (event, ...args) => {
    if (!trusted(event)) return fail('unavailable')
    return args.length === 1 && validArchive(args[0]) ? orders.archive(args[0]) : fail('invalid-input')
  })
  ipc.handle(channels.site, (event, ...args) => trusted(event) && !args.length ? orders.site() : fail('unavailable'))
  ipc.handle(channels.setSite, (event, ...args) => {
    if (!trusted(event)) return fail('unavailable')
    return args.length === 1 && validSite(args[0]) ? orders.setSite(args[0]) : fail('invalid-input')
  })
  ipc.handle(channels.tracks, (event, ...args) => trusted(event) && !args.length ? orders.tracks() : fail('unavailable'))
  ipc.handle(channels.setTrack, (event, ...args) => {
    if (!trusted(event)) return fail('unavailable')
    return args.length === 1 && validTrack(args[0]) ? orders.setTrack(args[0]) : fail('invalid-input')
  })
  return () => { for (const name of Object.values(channels)) ipc.removeHandler(name) }
}

module.exports = { channels, ordersPartition, createNy27Orders, registerNy27OrdersIpc, secureNy27OrdersSession }
