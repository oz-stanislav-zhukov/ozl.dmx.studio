'use strict'

// Local fixture on Windows: real DPAPI, production preload/IPC, isolated TLS.
// Never run this against NY27 or any real Studio profile.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const https = require('node:https')
const http = require('node:http')
const { X509Certificate, randomBytes } = require('node:crypto')
const { app, BrowserWindow, ipcMain, safeStorage, session } = require('electron')
const { lockNavigation, secureSession } = require('../policy.cjs')
const { lockNy27Window, secureNy27Session, ny27WindowOptions } = require('../ny27.cjs')
const { createNy27AdminVault, storageName } = require('../ny27-admin-vault.cjs')
const { cookieName, loginPath, logoutPath, registerNy27AdminIpc,
  createNy27AdminSession, createNy27AdminAccess } = require('../ny27-admin-access.cjs')

assert.equal(process.platform, 'win32')
const work = fs.realpathSync(process.env.OZL_NY27_ADMIN_QA)
assert.equal(path.dirname(work).toLowerCase(), fs.realpathSync(os.tmpdir()).toLowerCase())
assert.match(path.basename(work), /^ozl-ny27-key-qa-[a-f0-9]+$/)
const profile = fs.realpathSync(path.join(work, 'profile'))
const dist = fs.realpathSync(path.join(work, 'dist'))
assert.equal(path.dirname(profile), work)
assert.equal(path.dirname(dist), work)
const cert = fs.readFileSync(path.join(work, 'fixture-cert.pem'))
const privateKey = fs.readFileSync(path.join(work, 'fixture-key.pem'))
const fingerprint = new X509Certificate(cert).fingerprint256
const qaKey = randomBytes(32).toString('base64url')
const wrongKey = randomBytes(32).toString('base64url')
const redirectKey = randomBytes(32).toString('base64url')
const passwordCookie = 'ny27_admin'
const servers = []
const interactions = []
const transportResults = []
const studioWrites = []
let remoteOrigin, adminSequence = 0, unhealthy = false, redirectHits = 0
let removeIpc

app.setPath('userData', profile)
app.setPath('sessionData', profile)
app.enableSandbox()
app.commandLine.appendSwitch('disable-background-networking')
app.commandLine.appendSwitch('disable-component-update')
app.commandLine.appendSwitch('disable-sync')
app.commandLine.appendSwitch('no-proxy-server')
app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1')

async function listen(server, protocol) {
  servers.push(server)
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  return protocol + '://127.0.0.1:' + server.address().port
}
function tlsFixture(selected) {
  selected.setCertificateVerifyProc((request, done) => {
    try {
      if (request.hostname === '127.0.0.1' &&
          new X509Certificate(request.certificate.data).fingerprint256 === fingerprint) return done(0)
    } catch {}
    done(-2)
  })
}
function json(res, value, code = 200, headers = {}) {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers })
  res.end(JSON.stringify(value))
}
function studioServe(req, res) {
  if (req.method !== 'GET') {
    studioWrites.push(req.method)
    return json(res, {}, 405)
  }
  if (req.url === '/api/status') return json(res, { error: 'localhost fixture' }, 503)
  if (req.url === '/api/profiles') return json(res, [])
  if (req.url === '/api/info') return json(res, { version: 'QA native admin' })
  const rel = req.url === '/' ? 'index.html' : /^\/assets\/[A-Za-z0-9_.-]+$/.test(req.url) ? req.url.slice(1) : null
  if (rel) {
    const file = path.resolve(dist, rel)
    const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.woff2': 'font/woff2' }
    if (fs.existsSync(file)) {
      res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' })
      return fs.createReadStream(file).pipe(res)
    }
  }
  res.writeHead(404).end()
}
async function adminServe(req, res) {
  const cookie = (req.headers.cookie ?? '').includes(cookieName + '=')
  const pass = (req.headers.cookie ?? '').includes(passwordCookie + '=')
  if (req.url === '/unexpected-key-target') {
    redirectHits++
    return json(res, {}, 401)
  }
  if (req.method === 'GET' && req.url === '/api/admin/session') return json(res, { studio: cookie, password: pass })
  if (req.method === 'GET' && req.url === '/admin') {
    res.writeHead(200, { 'Content-Type': 'text/html', 'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'" })
    return res.end('<!doctype html><title>Local mock admin</title><h1>Fixture only</h1>')
  }
  if (req.method !== 'POST' || ![loginPath, logoutPath].includes(req.url)) return json(res, {}, 404)
  let body = ''
  for await (const chunk of req) {
    body += chunk
    if (body.length > 32) return json(res, {}, 413)
  }
  if (req.headers.origin !== remoteOrigin || !['none', 'same-origin', undefined].includes(req.headers['sec-fetch-site']) || body !== '{}') {
    interactions.push({ path: req.url, originValid: req.headers.origin === remoteOrigin,
      fetchSite: req.headers['sec-fetch-site'] ?? 'absent', bodyValid: body === '{}' })
    return json(res, {}, 403)
  }
  if (req.url === logoutPath) {
    interactions.push({ path: 'logout', hasAuthorization: !!req.headers.authorization, cookie,
      fetchSite: req.headers['sec-fetch-site'] ?? 'absent' })
    if (unhealthy) return json(res, {}, 503)
    return res.writeHead(204, {
      'Set-Cookie': cookieName + '=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0',
    }).end()
  }
  if (req.headers.authorization === 'Bearer ' + redirectKey) {
    interactions.push({ path: 'redirect', fetchSite: req.headers['sec-fetch-site'] ?? 'absent' })
    return res.writeHead(307, { Location: remoteOrigin + '/unexpected-key-target' }).end()
  }
  const recognized = req.headers.authorization === 'Bearer ' + qaKey
  interactions.push({ path: 'login', recognized, fetchSite: req.headers['sec-fetch-site'] ?? 'absent' })
  if (!recognized) return json(res, { error: 'Invalid key' }, 401)
  return json(res, { ok: true, scope: 'orders' }, 200, {
    'Set-Cookie': cookieName + '=fixture-session-' + (++adminSequence) + '; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=3600',
  })
}
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
async function until(predicate, label) {
  for (let i = 0; i < 160; i++) {
    if (await predicate()) return
    await wait(40)
  }
  throw Error('Timed out: ' + label + '; local request metadata: ' + JSON.stringify({ interactions, transportResults }))
}

async function run() {
  const studioOrigin = await listen(http.createServer(studioServe), 'http')
  remoteOrigin = await listen(https.createServer({ cert, key: privateKey }, (req, res) => {
    void adminServe(req, res).catch(() => res.destroy())
  }), 'https')
  const local = session.fromPartition('studio-admin-key-fixture-local', { cache: false })
  const isolated = session.fromPartition('studio-admin-key-fixture-remote', { cache: false })
  secureSession(local, () => studioOrigin)
  tlsFixture(isolated)
  secureNy27Session(isolated, remoteOrigin)
  assert.equal(isolated.getStoragePath(), null)
  const native = new BrowserWindow({ show: false, width: 1050, height: 760, webPreferences: {
    nodeIntegration: false, sandbox: true, contextIsolation: true, session: local,
    preload: path.resolve(__dirname, '../preload.cjs'),
  } })
  lockNavigation(native.webContents, studioOrigin)
  native.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  const vault = createNy27AdminVault(profile, safeStorage)
  assert.equal(await vault.available(), true, 'actual Windows safeStorage must be available')
  const observedNetwork = {
    cookies: isolated.cookies,
    async fetch(address, options) {
      const response = await isolated.fetch(address, options)
      transportResults.push({ status: response.status, url: response.url === address ? 'pinned' : response.url ? 'other' : 'empty',
        redirected: response.redirected })
      return response
    },
  }
  const access = createNy27AdminAccess(vault, () => createNy27AdminSession(observedNetwork, remoteOrigin))
  let signedIn = 0, cleared = 0
  removeIpc = registerNy27AdminIpc(ipcMain, native.webContents, studioOrigin, access, {
    signedIn: () => { signedIn++ }, cleared: () => { cleared++ },
  })
  const js = expr => native.webContents.executeJavaScript(expr, true)
  const element = sel => 'document.querySelector(' + JSON.stringify(sel) + ')'
  const click = sel => js(element(sel) + '.click()')
  const tab = '#studio-setting-ny27'
  const status = '#ny27-admin-key-status'
  const field = '#ny27-admin-key'
  const form = '.ny27-key-settings__form'
  const openSettings = async lang => {
    await click('.rail__btn[aria-label="' + (lang === 'en' ? 'Settings' : 'Настройки') + '"]')
    await until(() => js('!!' + element(tab)), 'native-only settings tab')
    await click(tab)
    await until(() => js('!!' + element(status)), 'key status')
  }
  const expect = (code, label) => until(() => js(element(status) + '.dataset.code===' + JSON.stringify(code)), label)
  const fill = key => js(`(() => {
    const field = ${element(field)};
    field.value = ${JSON.stringify(key)};
    field.dispatchEvent(new Event('input', { bubbles: true }));
  })()`)
  const submit = async key => {
    await fill(key)
    await until(() => js('!' + element(form + ' button') + '.disabled'), 'save enabled')
    await click(form + ' button')
    assert.equal(await js(element(field) + '.value'), '')
  }

  await native.loadURL(studioOrigin + '/')
  await openSettings('ru')
  await expect('idle', 'initial report')
  assert.equal(await js(element(field) + '.type'), 'password')
  assert.equal(interactions.length, 0)
  await submit(wrongKey)
  await expect('rejected', 'wrong key rejected')
  assert.equal(await vault.exists(), false)
  await submit(redirectKey)
  await expect('unavailable', 'native redirect refused')
  assert.equal(redirectHits, 0, 'credential request must never follow a same-origin redirect')
  assert.equal(await vault.exists(), false)
  await submit(qaKey)
  await expect('signed-in', 'key sign-in and encryption')
  assert.equal(signedIn, 1)
  assert(await vault.read() === qaKey)
  const encrypted = fs.readFileSync(path.join(profile, storageName))
  assert(!encrypted.includes(Buffer.from(qaKey)))
  assert.equal(await js('JSON.stringify(localStorage).includes(' + JSON.stringify(qaKey) + ')'), false)
  assert.equal(await js('location.href.includes(' + JSON.stringify(qaKey) + ')'), false)
  assert.equal((await local.cookies.get({ name: cookieName })).length, 0)
  const cookie = (await isolated.cookies.get({ name: cookieName }))[0]
  assert(cookie.secure && cookie.httpOnly && cookie.hostOnly && cookie.sameSite === 'strict')
  await isolated.cookies.set({ url: remoteOrigin + '/api/admin/session', name: passwordCookie,
    value: 'existing-password-session', secure: true, httpOnly: true, sameSite: 'strict', path: '/api/admin' })

  const child = new BrowserWindow(ny27WindowOptions(native, isolated))
  child.removeMenu()
  lockNy27Window(child, remoteOrigin)
  await child.loadURL(remoteOrigin + '/admin')
  const childState = () => child.webContents.executeJavaScript("fetch('/api/admin/session').then(r=>r.json())")
  assert.deepEqual(await childState(), { studio: true, password: true })
  assert.deepEqual(await child.webContents.executeJavaScript(
    "({ native: typeof window.ozlNy27AdminKey, cookie: document.cookie, opener: window.opener === null })",
  ), { native: 'undefined', cookie: '', opener: true })
  assert.equal(interactions.filter(x => x.path === 'login').length, 2)

  // Simulate a new app instance's empty in-memory admin partition. It can
  // restore the dedicated sign-in from the same protected Windows file.
  const reopened = session.fromPartition('studio-admin-key-fixture-reopened', { cache: false })
  tlsFixture(reopened)
  secureNy27Session(reopened, remoteOrigin)
  const afterRestart = createNy27AdminAccess(vault, () => createNy27AdminSession(reopened, remoteOrigin))
  assert.equal((await afterRestart.authorizeStored()).code, 'signed-in')
  assert.equal((await reopened.cookies.get({ name: cookieName })).length, 1)
  assert.equal((await reopened.cookies.get({ name: passwordCookie })).length, 0)
  assert.equal(await createNy27AdminSession(reopened, remoteOrigin).signOut(), 'removed')

  await native.setSize(390, 620)
  const bounds = await js(`(() => {
    const form = ${element(form)}.getBoundingClientRect();
    const field = ${element(field)}.getBoundingClientRect();
    return form.width > 0 && field.left >= form.left && field.right <= form.right + 1 && field.height >= 44;
  })()`)
  assert(bounds)
  await js('document.fonts.ready.then(() => true)')
  await wait(300)
  fs.writeFileSync(path.join(work, 'settings-ru.png'), (await native.webContents.capturePage()).toPNG())

  await click('.ny27-key-settings__actions button')
  await expect('removed', 'dedicated session logout')
  assert.equal(cleared, 1)
  assert.equal(await vault.exists(), false)
  assert.deepEqual(await childState(), { studio: false, password: true })
  const logout = interactions.find(row => row.path === 'logout')
  assert(logout && !logout.hasAuthorization && logout.cookie, 'remote logout sees only its session cookie and no key')
  assert.deepEqual(studioWrites, [])

  await js(`localStorage.setItem('ozldmx.appearance', JSON.stringify({theme:'light',lang:'en'}))`)
  await native.loadURL(studioOrigin + '/')
  await openSettings('en')
  await expect('removed', 'removed state has no key')
  await submit(qaKey)
  await expect('signed-in', 'English key sign-in')
  await native.setSize(1050, 760)
  await js('document.fonts.ready.then(() => true)')
  await wait(300)
  fs.writeFileSync(path.join(work, 'settings-en.png'), (await native.webContents.capturePage()).toPNG())
  unhealthy = true
  await click('.ny27-key-settings__actions button')
  await expect('removed-local', 'offline forget clears local session and key')
  assert.equal(await vault.exists(), false)
  assert.deepEqual(await childState(), { studio: false, password: true })
  console.log('PASS NY27 admin key: Windows DPAPI; Settings RU/EN; exact native POST Origin and isolated cookie; no renderer key, protected password session; rejection and offline clear.')
  console.log('Native Sec-Fetch-Site: ' + [...new Set(interactions.map(x => x.fetchSite))].join(', '))
}

const deadline = setTimeout(() => finish(4), 30000)
app.whenReady().then(run).then(() => finish(0)).catch(error => {
  console.error(error)
  finish(1)
})
function finish(code) {
  clearTimeout(deadline)
  removeIpc?.()
  for (const w of BrowserWindow.getAllWindows()) w.destroy()
  for (const s of servers) {
    s.closeAllConnections()
    s.close()
  }
  app.exit(code)
}
