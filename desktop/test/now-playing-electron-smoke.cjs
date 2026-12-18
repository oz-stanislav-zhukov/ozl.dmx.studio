'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { app, BrowserWindow, ipcMain, session } = require('electron')
const { isLocalPublisherFrame } = require('../ny27-now-playing.cjs')
const { lockNavigation, secureSession } = require('../policy.cjs')

const root = fs.realpathSync(process.env.OZL_NY27_CONTROL_QA)
assert.equal(path.dirname(root).toLowerCase(), fs.realpathSync(os.tmpdir()).toLowerCase())
assert.match(path.basename(root), /^ozl-now-playing-qa-[a-f0-9]{32}$/)
const dist = fs.realpathSync(path.join(root, 'dist'))
const data = fs.realpathSync(path.join(root, 'profile'))
assert.equal(path.dirname(dist), root)
assert.equal(path.dirname(data), root)
app.setPath('userData', data)
app.setPath('sessionData', data)
app.enableSandbox()
for (const flag of ['disable-background-networking', 'disable-component-update', 'disable-sync', 'no-proxy-server']) {
  app.commandLine.appendSwitch(flag)
}

const mime = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.woff2': 'font/woff2', '.woff': 'font/woff' }
const received = []
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1')
  if (req.method !== 'GET') {
    received.push(req.method + ' ' + url.pathname)
    return res.writeHead(405).end()
  }
  if (['/api/info', '/api/status', '/api/profiles'].includes(url.pathname)) {
    res.setHeader('Content-Type', 'application/json')
    if (url.pathname === '/api/status') return res.writeHead(503).end('{"error":"offline fixture"}')
    return res.end(url.pathname === '/api/profiles' ? '[]' : '{"version":"qa"}')
  }
  const rel = url.pathname === '/' ? 'index.html' : /^\/assets\/[a-zA-Z0-9_.-]+$/.test(url.pathname) ? url.pathname.slice(1) : null
  if (!rel) return res.writeHead(404).end()
  const file = path.join(dist, rel)
  if (!fs.existsSync(file)) return res.writeHead(404).end()
  res.setHeader('Content-Type', mime[path.extname(file)] || 'application/octet-stream')
  fs.createReadStream(file).pipe(res)
})

async function until(check, label) {
  for (let i = 0; i < 160; i++) {
    if (await check()) return
    await new Promise(r => setTimeout(r, 50))
  }
  throw Error('Timed out: ' + label)
}

async function run() {
  await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok) })
  const origin = 'http://127.0.0.1:' + server.address().port
  const changes = []
  let reads = 0
  let report = { configured: true, enabled: false, state: 'disabled' }
  function makeWindow(label, usePreload) {
    const isolated = session.fromPartition('ny27-publisher-qa-' + label)
    secureSession(isolated, () => origin)
    const preload = usePreload ? path.join(__dirname, '..', 'preload.cjs') : undefined
    const win = new BrowserWindow({ show: false, width: 1366, height: 768, webPreferences: {
      sandbox: true, nodeIntegration: false, contextIsolation: true, backgroundThrottling: false, session: isolated, ...(preload ? { preload } : {}),
    } })
    lockNavigation(win.webContents, origin)
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    return win
  }
  const win = makeWindow('local', true)
  const full = win.webContents
  ipcMain.handle('ny27-now-playing:get', (event, ...args) => {
    assert.ok(isLocalPublisherFrame(event, full, origin) && !args.length)
    reads++
    return { accepted: true, report }
  })
  ipcMain.handle('ny27-now-playing:set', (event, enabled) => {
    assert.ok(isLocalPublisherFrame(event, full, origin) && typeof enabled === 'boolean' && report.configured)
    changes.push(enabled)
    report = { configured: true, enabled, state: enabled ? 'waiting' : 'disabled' }
    return { accepted: true, report }
  })
  const localJS = expr => full.executeJavaScript(expr, true)
  const btn = JSON.stringify('button[role=switch][aria-labelledby=ny27-now-playing-label]')
  const state = () => localJS("document.querySelector('#ny27-now-playing-status')?.dataset.state")
  const click = () => localJS('document.querySelector(' + btn + ').click()')
  const open = async (web, lang) => {
    const label = lang === 'ru' ? 'Заказы NY27' : 'NY27 requests'
    const selector = JSON.stringify('.rail__btn[aria-label="' + label + '"]')
    await until(() => web.executeJavaScript('!!document.querySelector(' + selector + ')'), 'NY27 rail')
    await web.executeJavaScript('document.querySelector(' + selector + ').click()')
  }

  await win.loadURL(origin + '/')
  await open(full, 'ru')
  await until(async () => (await state()) === 'disabled', 'RU disabled state')
  assert.equal(await localJS("document.querySelector('#ny27-now-playing-label').textContent"), 'Показывать трек на NY27')
  assert.deepEqual(changes, [])
  assert.ok(reads > 0)
  assert.equal(await localJS('(() => { const b=document.querySelector(' + btn + '); b.focus(); return document.activeElement===b })()'), true)
  await click()
  await until(async () => (await state()) === 'waiting', 'enabled, not an invented active state')
  assert.deepEqual(changes, [true])
  report = { configured: true, enabled: true, state: 'active' }
  await until(async () => (await state()) === 'active', 'acknowledgment state from local read')
  assert.equal(await localJS('document.querySelector(' + btn + ').getAttribute("aria-checked")'), 'true')
  await click()
  await until(async () => (await state()) === 'disabled', 'disabled without restart')
  assert.deepEqual(changes, [true, false])
  report = { configured: false, enabled: false, state: 'not-configured' }
  await until(async () => (await state()) === 'not-configured', 'token not configured')
  assert.equal(await localJS('document.querySelector(' + btn + ').disabled'), true)

  await localJS("localStorage.setItem('ozldmx.appearance',JSON.stringify({lang:'en'})); true")
  win.setSize(375, 650)
  await win.loadURL(origin + '/')
  await open(full, 'en')
  await until(async () => (await state()) === 'not-configured', 'English after reload')
  assert.equal(await localJS("document.querySelector('#ny27-now-playing-label').textContent"), 'Show the track on NY27')
  assert.ok(await localJS('(() => {const r=document.querySelector(' + btn + ').getBoundingClientRect(); return r.right <= innerWidth && r.left >= 0})()'))
  assert.deepEqual(changes, [true, false])

  const browser = makeWindow('browser', false)
  await browser.loadURL(origin + '/')
  await open(browser.webContents, 'ru')
  assert.deepEqual(await browser.webContents.executeJavaScript(
    "({api:typeof window.ozlNy27NowPlaying,control:!!document.querySelector('#ny27-now-playing-title')})"
  ), { api: 'undefined', control: false })
  assert.deepEqual(received, [])
  console.log('PASS native hidden Now Playing switch: RU/EN, narrow/desktop, disabled/waiting/ACK/missing key, focus, no initial writes, absent in ordinary browser.')
}

const timer = setTimeout(() => finish(4), 26000)
app.whenReady().then(run).then(() => finish(0), error => { console.error(error); finish(1) })
function finish(code) {
  clearTimeout(timer)
  for (const w of BrowserWindow.getAllWindows()) w.destroy()
  server.closeAllConnections()
  server.close()
  app.exit(code)
}

