'use strict'

// Sealed R10 + real Windows Electron sandbox/preload/DPAPI. All three
// servers below bind loopback; never supply a real NY27 or Studio profile.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const http = require('node:http')
const https = require('node:https')
const { spawn } = require('node:child_process')
const { createHash, X509Certificate, randomBytes } = require('node:crypto')
const { app, BrowserWindow, ipcMain, safeStorage, session } = require('electron')
const { lockNavigation, secureSession } = require('../policy.cjs')
const { secureNy27Session } = require('../ny27.cjs')
const { createNy27AdminVault, storageName } = require('../ny27-admin-vault.cjs')
const { cookieName, loginPath, registerNy27AdminIpc, createNy27AdminSession,
  createNy27AdminAccess } = require('../ny27-admin-access.cjs')
const { createNy27Orders, registerNy27OrdersIpc, secureNy27OrdersSession } = require('../ny27-orders.cjs')

assert.equal(process.platform, 'win32')
assert.equal(process.versions.electron, '45.8.1')
const stage = fs.realpathSync(process.env.OZL_NY27_ORDERS_QA_STAGE)
assert.equal(path.dirname(stage).toLowerCase(), fs.realpathSync(os.tmpdir()).toLowerCase())
assert.match(path.basename(stage), /^ozl-ny27-orders-ipc-[0-9a-f]+$/)
const archive = path.join(stage, 'sealed-r10.zip')
assert.equal(createHash('sha256').update(fs.readFileSync(archive)).digest('hex'),
  '5228f1702b0b71ca7e39c585b37246b28a73e21960aa6b9973cca0aa13f10a72')
const runtime = fs.realpathSync(path.join(stage, 'unpacked'))
const profile = fs.realpathSync(path.join(stage, 'profile'))
const data = fs.realpathSync(path.join(stage, 'data'))
const candidate = path.join(stage, 'dist')
const dist = fs.existsSync(candidate) ? fs.realpathSync(candidate) : undefined
for (const dir of [runtime, profile, data, dist].filter(Boolean)) assert.equal(path.dirname(dir), stage)
assert.deepEqual(fs.readdirSync(profile), [])
assert.deepEqual(fs.readdirSync(data), [])
const node = fs.realpathSync(process.env.OZL_NY27_ORDERS_QA_NODE)
const cert = fs.readFileSync(path.join(stage, 'fixture-cert.pem'))
const key = fs.readFileSync(path.join(stage, 'fixture-key.pem'))
const fingerprint = new X509Certificate(cert).fingerprint256
const password = randomBytes(32).toString('base64url')
const servers = [], requests = [], stopCallbacks = [], studioWrites = []
const idPath = '/api/admin/requests/'
let siteChild, upstream, origin, shredReply, blockedRequests = 0
app.setName('ozl.dmx.studio native orders test only')
app.setPath('userData', profile)
app.setPath('sessionData', profile)
app.enableSandbox()
for (const flag of ['disable-background-networking', 'disable-component-update', 'disable-sync', 'no-proxy-server']) {
  app.commandLine.appendSwitch(flag)
}
app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost')

async function listen(server, scheme) {
  servers.push(server)
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  return scheme + '://127.0.0.1:' + server.address().port
}
function trustLocalCert(s) {
  s.setCertificateVerifyProc((r, done) => {
    try {
      if (r.hostname === '127.0.0.1' && new X509Certificate(r.certificate.data).fingerprint256 === fingerprint) return done(0)
    } catch {}
    done(-2)
  })
}

async function startSealedNode() {
  const proxy = https.createServer({ cert, key }, (req, res) => {
    if (!upstream || req.headers.host !== '127.0.0.1:' + proxy.address().port || !/^\/api\/(?:admin|requests)(?:[\/]|$)/.test(req.url) ||
        req.url.includes('\\') || req.url.includes('?')) {
      blockedRequests++
      res.writeHead(421).end()
      return
    }
    const proxied = http.request(new URL(req.url, upstream), {
      method: req.method,
      headers: { ...req.headers, 'x-forwarded-proto': 'https', 'x-real-ip': '127.0.0.1' },
    }, back => {
      const passwordCookie = /(?:^|;\s*)ny27_admin=/.test(req.headers.cookie ?? '')
      const delegatedCookie = (req.headers.cookie ?? '').includes(cookieName + '=')
      requests.push({ method: req.method, path: req.url, status: back.statusCode, passwordCookie, delegatedCookie,
        hasBearer: !!req.headers.authorization, originOK: req.headers.origin === origin,
        hasCSRF: !!req.headers['x-ny27-csrf'] })
      if (req.method === 'PATCH' && req.url === shredReply && delegatedCookie && back.statusCode === 200) {
        shredReply = undefined
        back.resume()
        back.once('end', () => res.socket?.destroy())
        return
      }
      res.writeHead(back.statusCode, back.headers)
      back.pipe(res)
    })
    proxied.once('error', () => { if (!res.headersSent) res.writeHead(502); res.end() })
    res.once('close', () => proxied.destroy())
    req.pipe(proxied)
  })
  origin = await listen(proxy, 'https')
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
    ['path', 'systemroot', 'windir', 'temp', 'tmp', 'comspec'].includes(name.toLowerCase())))
  Object.assign(env, {
    NODE_ENV: 'production', NY27_PORT: '0', NY27_ORIGIN: origin, NY27_DATA_DIR: data,
    NY27_TRUST_LOOPBACK_PROXY: '1', NY27_STUDIO_ADMIN: '1', NY27_ADMIN_PASSWORD: password,
  })
  siteChild = spawn(node, ['server/index.js'], { cwd: runtime, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  siteChild.stderr.resume()
  upstream = await new Promise((resolve, reject) => {
    let raw = ''
    const timer = setTimeout(() => reject(Error('Sealed R10 did not announce loopback')), 7000)
    siteChild.stdout.on('data', chunk => {
      raw = (raw + chunk).slice(-2048)
      const found = /NY27 listening on (http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4})/.exec(raw)
      if (found) { clearTimeout(timer); resolve(found[1]) }
    })
    siteChild.once('error', () => { clearTimeout(timer); reject(Error('Unable to start sealed R10')) })
    siteChild.once('exit', code => { clearTimeout(timer); reject(Error('Sealed R10 exited: ' + code)) })
  })
}

function callSite(route, method = 'GET', value, extras = {}) {
  return new Promise((resolve, reject) => {
    const body = value === undefined ? '' : JSON.stringify(value)
    const headers = { ...(body ? { Origin: origin, 'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(body) } : {}), ...extras }
    const req = https.request(new URL(route, origin), { method, ca: cert, headers }, res => {
      let text = ''
      res.on('data', bytes => { text += bytes; if (text.length > 200_000) req.destroy(Error('Oversized fixture')) })
      res.on('end', () => {
        let json = null
        if (text) json = JSON.parse(text)
        resolve({ code: res.statusCode, json, cookies: res.headers['set-cookie'] })
      })
    })
    req.once('error', reject)
    req.setTimeout(5000, () => req.destroy(Error('Fixture call timed out')))
    req.end(body)
  })
}

async function run() {
  await startSealedNode()
  const local = await listen(http.createServer((req, res) => {
    if (req.method !== 'GET') {
      studioWrites.push(req.method)
      return res.writeHead(405).end()
    }
    if (!dist) {
      if (req.url !== '/') return res.writeHead(404).end()
      return res.writeHead(200, { 'Content-Type': 'text/html',
        'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'" }).end('<!doctype html><title>Fixture</title>')
    }
    if (['/api/status', '/api/profiles', '/api/info'].includes(req.url)) {
      const value = req.url === '/api/status' ? { error: 'offline fixture' } : req.url === '/api/profiles' ? [] : { version: 'fixture' }
      return res.writeHead(req.url === '/api/status' ? 503 : 200,
        { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(value))
    }
    const rel = req.url === '/' ? 'index.html' : /^\/assets\/[A-Za-z0-9_.-]+$/.test(req.url) ? req.url.slice(1) : ''
    if (!rel) return res.writeHead(404).end()
    const file = path.join(dist, rel)
    if (!fs.existsSync(file) || !fs.realpathSync(file).startsWith(dist + path.sep)) return res.writeHead(404).end()
    const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff': 'font/woff', '.woff2': 'font/woff2' }
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] ?? 'application/octet-stream' })
    return fs.createReadStream(file).pipe(res)
  }), 'http')
  const localPartition = session.fromPartition('orders-qa-studio', { cache: false })
  const legacyPartition = session.fromPartition('orders-qa-web-isolated', { cache: false })
  const nativePartition = session.fromPartition('orders-qa-patch-isolated', { cache: false })
  secureSession(localPartition, () => local)
  trustLocalCert(legacyPartition)
  trustLocalCert(nativePartition)
  secureNy27Session(legacyPartition, origin)
  secureNy27OrdersSession(nativePartition, origin)
  assert.equal(nativePartition.getStoragePath(), null)
  assert.equal(legacyPartition.getStoragePath(), null)
  const vault = createNy27AdminVault(profile, safeStorage)
  assert(await vault.available(), 'actual DPAPI must be available')
  const admin = createNy27AdminAccess(vault, () => createNy27AdminSession(legacyPartition, origin))
  const orders = createNy27Orders(vault, () => nativePartition, origin, undefined, { ca: cert })
  const main = new BrowserWindow({ show: false, webPreferences: { session: localPartition, sandbox: true,
    contextIsolation: true, nodeIntegration: false, preload: path.resolve(__dirname, '../preload.cjs') } })
  lockNavigation(main.webContents, local)
  main.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  const changing = callback => orders.withCredentialChange(callback)
  const removeAdmin = registerNy27AdminIpc(ipcMain, main.webContents, local, {
    get: admin.get, save: saved => changing(() => admin.save(saved)), clear: () => changing(admin.clear),
  })
  const removeOrders = registerNy27OrdersIpc(ipcMain, main.webContents, local, orders)
  if (dist) ipcMain.handle('ny27-now-playing:get', event => {
    assert.equal(event.sender, main.webContents)
    assert.equal(event.senderFrame.url, local + '/')
    return { accepted: true, report: { configured: false, enabled: false, state: 'not-configured' } }
  })
  stopCallbacks.push(() => {
    removeAdmin()
    removeOrders()
    if (dist) ipcMain.removeHandler('ny27-now-playing:get')
    orders.close()
    if (!main.isDestroyed()) main.destroy()
  })
  await main.loadURL(local + '/')
  const js = source => main.webContents.executeJavaScript(source, true)
  assert.deepEqual(await js('Object.keys(window.ozlNy27Orders).sort()'), ['list', 'setStatus', 'status'])
  assert.equal(await js('typeof window.require'), 'undefined')
  assert.deepEqual(await js('window.ozlNy27Orders.list()'), { ok: false, code: 'not-configured' })
  assert.equal(requests.length, 0)

  const initial = []
  for (const title of ['Played fixture', 'Canceled fixture', 'Conflict fixture', 'Unknown outcome fixture']) {
    const result = await callSite('/api/requests', 'POST', { title, artist: 'Synthetic artist', name: 'Synthetic requester' })
    assert.equal(result.code, 201)
    initial.push(result.json.request.id)
  }
  const owner = await callSite('/api/admin/session', 'POST', { password })
  assert.equal(owner.code, 200)
  const cookie = owner.cookies[0].split(';')[0]
  const ownerHeaders = { Cookie: cookie, 'X-NY27-CSRF': owner.json.csrf }
  const provision = await callSite('/api/admin/studio-key', 'POST', { confirm: true }, ownerHeaders)
  assert.equal(provision.code, 201)
  const studioKey = provision.json.key
  const saved = await js('window.ozlNy27AdminKey.save(' + JSON.stringify(studioKey) + ')')
  assert.equal(saved.code, 'signed-in')
  assert(!fs.readFileSync(path.join(profile, storageName)).includes(Buffer.from(studioKey)))
  await legacyPartition.cookies.set({ url: origin + '/api/admin/session', name: 'ny27_admin',
    value: cookie.slice(cookie.indexOf('=') + 1), secure: true, httpOnly: true, sameSite: 'strict', path: '/api/admin' })

  assert.deepEqual(await js('window.ozlNy27Orders.status()'), { ok: true, value: { authenticated: true } })
  let listed = await js('window.ozlNy27Orders.list()')
  assert.equal(listed.ok, true)
  assert.equal(listed.value.requests.length, 4)
  const allFields = ['artist', 'createdAt', 'id', 'name', 'revision', 'status', 'title']
  for (const row of listed.value.requests) {
    assert.deepEqual(Object.keys(row).sort(), allFields)
    assert.equal(row.name, 'Synthetic requester')
  }
  assert(!JSON.stringify(listed).includes(studioKey))
  assert.equal((await nativePartition.cookies.get({ name: 'ny27_admin' })).length, 0)
  assert.equal((await nativePartition.cookies.get({ name: cookieName })).length, 1)
  assert.equal((await localPartition.cookies.get({ name: cookieName })).length, 0)
  const keyRequests = requests.filter(r => r.path === '/api/admin/studio-key').length
  await assert.rejects(nativePartition.fetch(origin + '/api/admin/studio-key', { credentials: 'include' }))
  assert.equal(requests.filter(r => r.path === '/api/admin/studio-key').length, keyRequests)
  const patch = input => js('window.ozlNy27Orders.setStatus(' + JSON.stringify(input) + ')')
  assert.deepEqual(await patch({ id: initial[0], revision: 1, status: 'played', path: '/api/admin/studio-key' }),
    { ok: false, code: 'invalid-input' })
  const played = await patch({ id: initial[0], revision: 1, status: 'played' })
  assert.equal(played.ok, true, 'real R10 PATCH must accept native Origin and CSRF')
  assert.equal(played.value.request.revision, 2)
  const canceled = await patch({ id: initial[1], revision: 1, status: 'canceled' })
  assert.equal(canceled.ok, true)
  let publicly = await callSite('/api/requests')
  assert(publicly.json.played.some(x => x.id === initial[0]) &&
    ![...publicly.json.queued, ...publicly.json.played].some(x => x.id === initial[1]))
  assert(!JSON.stringify(publicly.json).includes('Synthetic requester'))
  assert.equal((await patch({ id: initial[1], revision: 2, status: 'queued' })).ok, true)
  publicly = await callSite('/api/requests')
  assert(publicly.json.queued.some(x => x.id === initial[1]))

  assert.equal((await callSite(idPath + initial[2], 'PATCH', { revision: 1, status: 'played' }, ownerHeaders)).code, 200)
  assert.deepEqual(await patch({ id: initial[2], revision: 1, status: 'canceled' }), { ok: false, code: 'stale' })
  assert.deepEqual(await patch({ id: initial[3], revision: 1, status: 'played' }), { ok: false, code: 'stale' })
  assert.equal((await js('window.ozlNy27Orders.list()')).ok, true)
  shredReply = idPath + initial[3]
  const countBefore = requests.filter(r => r.path === shredReply && r.method === 'PATCH').length
  assert.deepEqual(await patch({ id: initial[3], revision: 1, status: 'played' }), { ok: false, code: 'unknown-outcome' })
  assert.deepEqual(await patch({ id: initial[3], revision: 1, status: 'played' }), { ok: false, code: 'stale' })
  assert.equal(requests.filter(r => r.path === idPath + initial[3] && r.method === 'PATCH').length, countBefore + 1)
  listed = await js('window.ozlNy27Orders.list()')
  assert(listed.value.requests.some(x => x.id === initial[3] && x.status === 'played' && x.revision === 2),
    'authoritative refresh sees a committed mutation after lost response')

  if (dist) {
    const element = selector => 'document.querySelector(' + JSON.stringify(selector) + ')'
    const till = async (predicate, description) => {
      const stop = Date.now() + 6500
      while (Date.now() < stop) {
        if (await js(predicate)) return
        await new Promise(resolve => setTimeout(resolve, 40))
      }
      throw Error('Production Studio UI did not reach: ' + description)
    }
    const click = async selector => {
      await till('!!' + element(selector), selector)
      await js(element(selector) + '.click()')
    }
    const workbench = '[data-ny27-orders]'
    const rowSelector = index => workbench + ' [data-order-id="' + initial[index] + '"]'
    await click('.rail__btn[aria-label="Заказы NY27"], .rail__btn[aria-label="NY27 requests"]')
    await till('!!' + element('[data-orders-synced]') + ' && !!' + element(rowSelector(1)), 'live queue via IPC')
    await click(rowSelector(1) + ' [data-order-remove]')
    await till('!!' + element('[data-orders-undo]') + ' && !' + element(rowSelector(1)), 'reversible removal')
    await click('[data-orders-undo]')
    await till('!!' + element(rowSelector(1)), 'actual undo returns to queue')
    await click(workbench + ' [data-tab-id="played"]')
    await till('!!' + element(rowSelector(0)) + ' && !!' + element(rowSelector(3)), 'history from R10 including reconciled commit')
    await click('.rail__btn[aria-label="Engine OS"]')
    await till('!' + element(workbench), 'native queue unmounted, polling no longer needed')
    console.log('PASS actual isolated Vue renderer through real Windows IPC and sealed R10 TLS: open native queue, remove, undo and played history.')
  }
  assert.equal((await callSite('/api/admin/studio-key', 'DELETE', { confirm: true }, ownerHeaders)).code, 204)
  assert.deepEqual(await js('window.ozlNy27Orders.list()'), { ok: false, code: 'signed-out' })
  assert.deepEqual(await js('window.ozlNy27Orders.list()'), { ok: false, code: 'rejected' })
  const removed = await js('window.ozlNy27AdminKey.clear()')
  assert.equal(removed.code, 'removed')
  assert.equal((await nativePartition.cookies.get({ name: cookieName })).length, 0)
  assert.equal((await legacyPartition.cookies.get({ name: cookieName })).length, 0)
  assert.equal((await legacyPartition.cookies.get({ name: 'ny27_admin' })).length, 1)
  assert.deepEqual(await js('window.ozlNy27Orders.list()'), { ok: false, code: 'not-configured' })
  assert.equal(await vault.exists(), false)

  const mutations = requests.filter(r => r.method === 'PATCH' && r.delegatedCookie)
  assert.equal(mutations.length, dist ? 7 : 5)
  assert(mutations.every(r => r.originOK && r.hasCSRF && !r.hasBearer && !r.passwordCookie))
  assert(requests.filter(r => r.hasBearer).every(r => r.path === loginPath && r.method === 'POST'))
  assert(!requests.some(r => r.delegatedCookie && (r.path.includes('/archive') || r.path.includes('/studio-key') ||
    r.method === 'DELETE')))
  assert.equal(blockedRequests, 0)
  assert.deepEqual(studioWrites, [])
  console.log('PASS sealed R10 + Electron 45.8.1 native queue: DPAPI, orders-only cookies, real TLS Origin/CSRF, typed list, play/cancel/restore, exact stale/unknown and no duplicate write, public redaction, revoke/clear.')
}

app.whenReady().then(run).catch(error => {
  // Only names/status codes, never cookies, bearer strings or personal rows.
  console.error(error.stack, '\nLocal route audit:', JSON.stringify(requests.slice(-18)))
  process.exitCode = 1
}).finally(async () => {
  for (const stop of stopCallbacks.reverse()) stop()
  if (siteChild && siteChild.exitCode === null) siteChild.kill()
  await Promise.all(servers.map(server => new Promise(resolve => {
    server.close(resolve)
    server.closeAllConnections()
  })))
  app.exit(process.exitCode ?? 0)
})
