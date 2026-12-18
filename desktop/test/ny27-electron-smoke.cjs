'use strict'

// Run with the pinned Electron binary, not the installed Studio. All windows
// stay hidden and all network listeners bind to 127.0.0.1. No real NY27 login.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { X509Certificate } = require('node:crypto')
const http = require('node:http')
const https = require('node:https')
const { app, BrowserWindow, session } = require('electron')
const { secureSession, lockNavigation } = require('../policy.cjs')
const { NY27_ADMIN_URL, NY27_PARTITION, isNy27AdminLink,
  secureNy27Session, lockNy27Window, ny27WindowOptions } = require('../ny27.cjs')

const tmp = fs.realpathSync(os.tmpdir())
const work = fs.realpathSync(process.env.OZL_NY27_QA_DIR)
assert.equal(path.dirname(work).toLowerCase(), tmp.toLowerCase())
assert.match(path.basename(work), /^ozl-ny27-check-[a-f0-9]+$/)
const profile = fs.realpathSync(path.join(work, 'profile'))
assert.equal(path.dirname(profile), work)
const dist = fs.realpathSync(path.join(work, 'dist'))
assert.equal(path.dirname(dist), work)
const cert = fs.readFileSync(path.join(work, 'fixture-cert.pem'))
const key = fs.readFileSync(path.join(work, 'fixture-key.pem'))
const fp = new X509Certificate(cert).fingerprint256
const token = 'local-qa-session'
const csrf = 'local-qa-csrf'
const studioWrites = []
const adminWrites = []
const servers = []
let blockedTraffic = 0

app.setPath('userData', profile)
app.setPath('sessionData', profile)
app.enableSandbox()
app.commandLine.appendSwitch('disable-background-networking')
app.commandLine.appendSwitch('disable-component-update')
app.commandLine.appendSwitch('disable-sync')
app.commandLine.appendSwitch('no-proxy-server')

async function listen(srv, protocol) {
  servers.push(srv)
  await new Promise((resolve, reject) => {
    srv.once('error', reject)
    srv.listen(0, '127.0.0.1', resolve)
  })
  return protocol + '://127.0.0.1:' + srv.address().port
}

function fixtureTLS(s) {
  // This step is test-only. Trust exactly our own loopback test certificate in
  // this private session; never use ignore-certificate-errors or the OS store.
  s.setCertificateVerifyProc((r, reply) => {
    try {
      if (r.hostname === '127.0.0.1' && new X509Certificate(r.certificate.data).fingerprint256 === fp) return reply(0)
    } catch {}
    reply(-2)
  })
}

function json(res, data, status = 200, extras = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extras })
  res.end(JSON.stringify(data))
}

const types = { '.js':'text/javascript', '.css':'text/css', '.html':'text/html', '.woff2':'font/woff2' }
function studioServe(req, res) {
  if (req.method !== 'GET') { studioWrites.push(req.url); res.writeHead(405).end(); return }
  if (req.url === '/api/status') return json(res, { error: 'offline mock' }, 503)
  if (req.url === '/api/info') return json(res, { version: 'qa' })
  if (req.url === '/api/profiles') return json(res, [])
  const rel = req.url === '/' ? 'index.html' : /^\/assets\/[A-Za-z0-9_.-]+$/.test(req.url) ? req.url.slice(1) : null
  if (rel !== null) {
    const file = path.resolve(dist, rel)
    if (fs.existsSync(file)) {
      res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' })
      return fs.createReadStream(file).pipe(res)
    }
  }
  res.writeHead(404).end()
}

async function until(check, label) {
  for (let i = 0; i < 120; i++) {
    if (await check()) return
    await new Promise(r => setTimeout(r, 50))
  }
  throw Error('Timed out: ' + label)
}

async function run() {
  const studioOrigin = await listen(http.createServer(studioServe), 'http')
  const refusedOrigin = await listen(https.createServer({ cert, key }, (_req, res) => {
    blockedTraffic++
    res.writeHead(204).end()
  }), 'https')
  const adminOrigin = await listen(https.createServer({ cert, key }, (req, res) => {
    const authenticated = req.headers.cookie === 'ny27_admin=' + token
    if (req.method !== 'GET') {
      adminWrites.push({ url: req.url, method: req.method, origin: req.headers.origin,
        sameSite: req.headers['sec-fetch-site'], csrf: req.headers['x-ny27-csrf'], authenticated })
      if (req.headers.origin !== adminOrigin || req.headers['sec-fetch-site'] !== 'same-origin') return json(res, {}, 403)
    }
    if (req.method === 'POST' && req.url === '/api/admin/session') {
      req.resume()
      return json(res, { authenticated: true, csrf }, 200, {
        'Set-Cookie': 'ny27_admin=' + token + '; Path=/api/admin; HttpOnly; SameSite=Strict; Secure',
      })
    }
    if (req.method === 'PATCH' && req.url === '/api/admin/requests/fixture') {
      req.resume()
      return json(res, { accepted: authenticated && req.headers['x-ny27-csrf'] === csrf })
    }
    if (req.method === 'GET' && req.url === '/api/admin/session') return json(res, { authenticated, ...(authenticated ? { csrf } : {}) })
    if (req.url === '/redirect') return res.writeHead(302, { Location: refusedOrigin + '/escaped' }).end()
    if (req.url === '/download') return res.writeHead(200, {
      'Content-Type': 'text/plain', 'Content-Disposition': 'attachment; filename="local-fixture.txt"',
    }).end('local-only')
    res.writeHead(200, { 'Content-Type': 'text/html', 'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'" })
    res.end('<!doctype html><title>Mock admin</title><h1 id="local-admin">Local-only admin fixture</h1>')
  }), 'https')

  const studioSession = session.fromPartition('ny27-test-studio', { cache: false })
  secureSession(studioSession, () => studioOrigin)
  const studio = new BrowserWindow({ show: false, width: 1050, height: 760,
    webPreferences: { session: studioSession, sandbox: true, nodeIntegration: false, contextIsolation: true } })
  lockNavigation(studio.webContents, studioOrigin)
  let popup
  studio.webContents.setWindowOpenHandler(details => {
    popup = details
    // Observe the CTA. Never connect to its real destination in this test.
    return { action: 'deny' }
  })
  const studioJS = js => studio.webContents.executeJavaScript(js, true)
  const click = selector => studioJS('document.querySelector(' + JSON.stringify(selector) + ').click()')
  await studio.loadURL(studioOrigin + '/')
  const ruRail = '.rail__btn[aria-label="Заказы NY27"]'
  await until(() => studioJS('!!document.querySelector(' + JSON.stringify(ruRail) + ')'), 'Russian rail')
  await click(ruRail)
  await until(() => studioJS('!!document.querySelector(".studio-ny27")'), 'NY27 view')
  const cta = '[data-orders-backup], .studio-ny27__link'
  const data = await studioJS(`(() => {
    const a = document.querySelector('${cta}');
    return { href:a.href, target:a.target, rel:a.rel, actualLink:a.tabIndex === 0,
      title:document.querySelector('.studio-ny27 h1').innerText,
      embedded:!!document.querySelector('.studio-ny27 iframe,.studio-ny27 input[type=password],.studio-ny27 webview') }
  })()`)
  assert.deepEqual(data, { href: NY27_ADMIN_URL, target: '_blank', rel: 'noopener noreferrer',
    actualLink: true, title: 'Заказы NY27', embedded: false })
  await click(cta)
  await until(() => popup !== undefined, 'desktop popup dispatch')
  assert.ok(isNy27AdminLink(popup.url))
  assert.equal(!!popup.postBody, false)
  assert.ok(!popup.referrer?.url || new URL(popup.referrer.url).origin === studioOrigin)

  await studioJS(`(() => {
    const a = JSON.parse(localStorage.getItem('ozldmx.appearance') || '{}');
    a.lang = 'en';
    localStorage.setItem('ozldmx.appearance', JSON.stringify(a));
  })()`)
  await studio.loadURL(studioOrigin + '/')
  await click('[data-menu="view"]')
  await studioJS(`[...document.querySelectorAll('.menu__panel button')].find(b=>b.innerText.trim()==='NY27 requests').click()`)
  assert.equal(await studioJS("document.querySelector('.studio-ny27 h1').innerText"), 'NY27 requests')
  await studio.setSize(420, 530)
  assert.ok(await studioJS(`(() => {
    const a = document.querySelector('${cta}').getBoundingClientRect();
    return a.right <= innerWidth && a.left >= 0;
  })()`))
  assert.deepEqual(studioWrites, [])

  const isolated = session.fromPartition(NY27_PARTITION, { cache: false })
  fixtureTLS(isolated)
  secureNy27Session(isolated, adminOrigin)
  const child = new BrowserWindow(ny27WindowOptions(studio, isolated))
  child.removeMenu()
  lockNy27Window(child, adminOrigin)
  const js = (expression, gesture = false) => child.webContents.executeJavaScript(expression, gesture)
  const adminUrl = adminOrigin + '/admin'
  await child.loadURL(adminUrl)
  assert.deepEqual(await js("({ require:typeof require, process:typeof process, ipc:typeof ipcRenderer, opener:window.opener === null, secure:isSecureContext })"),
    { require:'undefined', process:'undefined', ipc:'undefined', opener:true, secure:true })
  assert.equal(child.getTitle(), 'NY27 · ny27.ozliginus.com')
  assert.equal(await js("navigator.permissions.query({name:'geolocation'}).then(p=>p.state)"), 'denied')
  assert.equal(await js("window.open('/admin','_blank') === null", true), true)

  const request = async (route, method = 'GET', extra = {}) => js(`fetch(${JSON.stringify(route)},${JSON.stringify({
    method, credentials: 'same-origin', ...extra,
  })}).then(r=>r.json())`)
  assert.deepEqual(await request('/api/admin/session'), { authenticated: false })
  assert.deepEqual(await request('/api/admin/session', 'POST', {
    headers: { 'Content-Type': 'application/json' }, body: '{"password":"synthetic-local-only"}',
  }), { authenticated: true, csrf })
  assert.deepEqual(await request('/api/admin/session'), { authenticated:true, csrf })
  assert.deepEqual(await request('/api/admin/requests/fixture', 'PATCH', {
    headers: {'X-NY27-CSRF': csrf},
  }), { accepted:true })
  assert.deepEqual(adminWrites, [
    { url:'/api/admin/session', method:'POST', origin:adminOrigin, sameSite:'same-origin', csrf:undefined, authenticated:false },
    { url:'/api/admin/requests/fixture', method:'PATCH', origin:adminOrigin, sameSite:'same-origin', csrf, authenticated:true },
  ])
  const cookies = await isolated.cookies.get({ name: 'ny27_admin', url: adminOrigin + '/api/admin/session' })
  assert.equal(cookies.length, 1)
  assert.equal(cookies[0].httpOnly, true)
  assert.equal(cookies[0].secure, true)
  assert.equal(cookies[0].sameSite, 'strict')
  assert.deepEqual(await studioSession.cookies.get({ name: 'ny27_admin' }), [])
  assert.equal(isolated.getStoragePath(), null)

  for (const url of [studioOrigin + '/api/status', refusedOrigin + '/should-not-reach', '/redirect']) {
    assert.equal(await js(`fetch(${JSON.stringify(url)}).then(()=>true,()=>false)`), false)
  }
  // Same and cross origin framing plus redirecting the top-level document.
  assert.equal(await js(`new Promise(resolve => {
    const f=document.createElement('iframe');
    f.src='/api/admin/session'; f.onload=()=>resolve(f.contentDocument?.body?.textContent?.includes('authenticated') === true);
    document.body.append(f);
    setTimeout(()=>resolve(false),250);
  })`), false)
  await js("location.href='/redirect'; void 0", true)
  await new Promise(r => setTimeout(r, 180))
  assert.equal(child.webContents.getURL(), adminUrl)
  assert.equal(blockedTraffic, 0)
  assert.deepEqual(studioWrites, [])
  console.log('PASS NY27: Vue RU/EN rail and menu, exact no-opener CTA, nonpersistent isolated Electron HTTPS + HttpOnly/SameSite + CSRF, denied cross-origin, frame, popup and permission.')
}

const deadline = setTimeout(() => app.exit(4), 26000)
app.whenReady().then(run).then(() => finish(0)).catch(error => {
  console.error(error)
  finish(1)
})
function finish(code) {
  clearTimeout(deadline)
  for (const w of BrowserWindow.getAllWindows()) w.destroy()
  for (const s of servers) { s.closeAllConnections(); s.close() }
  app.exit(code)
}
