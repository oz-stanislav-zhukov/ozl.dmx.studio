'use strict'

// Pinned Windows Electron, a hidden window, and a disposable offline profile.
// No Studio bridge, Numark, DMX, NY27, real browser session or user settings.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { app, BrowserWindow, session } = require('electron')
const { lockNavigation, secureSession } = require('../policy.cjs')

assert.equal(process.platform, 'win32')
assert.equal(process.versions.electron, '45.8.1')
const stage = fs.realpathSync(process.env.OZL_TITLEBAR_QA)
assert.equal(path.dirname(stage).toLowerCase(), fs.realpathSync(os.tmpdir()).toLowerCase())
assert.match(path.basename(stage), /^ozl-titlebar-qa-[0-9a-f]+$/)
const profile = fs.realpathSync(path.join(stage, 'profile'))
const dist = fs.realpathSync(path.join(stage, 'dist'))
assert.equal(path.dirname(profile), stage)
assert.equal(path.dirname(dist), stage)
assert.deepEqual(fs.readdirSync(profile), [])
const title = 'Engine Studio'
const caption = fs.readFileSync(path.join(__dirname, '../caption.css'), 'utf8')
let window, localWrites = 0

app.setName('Engine Studio titlebar QA only')
app.setPath('userData', profile)
app.setPath('sessionData', profile)
app.enableSandbox()
for (const flag of ['disable-background-networking', 'disable-component-update', 'disable-sync', 'no-proxy-server']) {
  app.commandLine.appendSwitch(flag)
}
app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1')

const server = http.createServer((req, res) => {
  if (req.method !== 'GET') { localWrites++; return res.writeHead(405).end() }
  if (['/api/status', '/api/info', '/api/profiles'].includes(req.url)) {
    const value = req.url === '/api/status' ? { error: 'offline fixture' } : req.url === '/api/info' ? { version: 'fixture' } : []
    return res.writeHead(req.url === '/api/status' ? 503 : 200, { 'Content-Type': 'application/json' }).end(JSON.stringify(value))
  }
  const relative = req.url === '/' ? 'index.html' : /^\/assets\/[a-zA-Z0-9_.-]+$/.test(req.url) ? req.url.slice(1) : ''
  if (!relative) return res.writeHead(404).end()
  const resolved = path.join(dist, relative)
  if (!fs.existsSync(resolved) || !fs.realpathSync(resolved).startsWith(dist + path.sep)) return res.writeHead(404).end()
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.woff': 'font/woff' }
  res.writeHead(200, { 'Content-Type': types[path.extname(resolved)] ?? 'application/octet-stream' })
  fs.createReadStream(resolved).pipe(res)
})
const metrics = (() => {
  const bar = document.querySelector('.menubar')
  const brand = bar?.querySelector('.menubar__brand')
  const mark = brand?.querySelector('.menubar__mark')
  const menu = bar?.querySelector('[data-menu=file]')
  if (!brand || !mark || !menu) return null
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1
  const ctx = canvas.getContext('2d')
  const rgba = color => {
    ctx.clearRect(0, 0, 1, 1)
    ctx.fillStyle = color
    ctx.fillRect(0, 0, 1, 1)
    return [...ctx.getImageData(0, 0, 1, 1).data]
  }
  const lin = v => v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + .055) / 1.055) ** 2.4
  const luminance = rgb => rgb.slice(0, 3).reduce((sum, v, i) => sum + lin(v) * [.2126, .7152, .0722][i], 0)
  const rgb = rgba(getComputedStyle(bar).backgroundColor)
  const bg = luminance(rgb)
  const ratio = color => {
    const fg = luminance(rgba(color))
    return (Math.max(fg, bg) + .05) / (Math.min(fg, bg) + .05)
  }
  const brandStyle = getComputedStyle(brand)
  const icon = mark.getBoundingClientRect()
  return {
    title: document.title, name: brand.textContent.trim(), iconWidth: icon.width, iconHeight: icon.height,
    paths: mark.querySelectorAll('path').length, hidden: mark.getAttribute('aria-hidden'),
    draggable: getComputedStyle(bar).getPropertyValue('app-region'),
    clickable: getComputedStyle(menu).getPropertyValue('app-region'),
    select: brandStyle.userSelect, textContrast: ratio(brandStyle.color), rgb,
    markContrast: [...mark.querySelectorAll('path')].map(p => ratio(getComputedStyle(p).stroke)),
    menuStartsAfterBrand: menu.getBoundingClientRect().left >= brand.getBoundingClientRect().right - .1,
  }
}).toString()
const themes = ['ny27', 'default', 'light', 'emerald', 'night-blue', 'par8dj', 'engine-dj', 'mono', 'copper', 'phosphor', 'paper']
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
async function captureCurrentCaption(theme, expected) {
  // Hidden Chromium may return the previous compositor frame on the first
  // capture after a theme switch. Verify an unobstructed background pixel.
  for (let i = 0; i < 10; i++) {
    await wait(75)
    const image = await window.webContents.capturePage({ x: 0, y: 0, width: 500, height: 34 }, { stayHidden: true })
    if (!image.isEmpty()) {
      const [b, g, r, a] = image.toBitmap().subarray(0, 4)
      if ([r, g, b, a].every((channel, index) => Math.abs(channel - expected[index]) <= 3)) {
        fs.writeFileSync(path.join(stage, 'titlebar-' + theme + '.png'), image.toPNG())
        return
      }
    }
  }
  throw Error('Hidden capture did not paint the current theme: ' + theme)
}

async function run() {
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  const origin = 'http://127.0.0.1:' + server.address().port
  const isolated = session.fromPartition('engine-studio-titlebar-qa', { cache: false })
  secureSession(isolated, () => origin)
  window = new BrowserWindow({ show: false, width: 1040, height: 660, title, titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#161b20', symbolColor: '#e4e9ef', height: 34 },
    webPreferences: { session: isolated, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  })
  lockNavigation(window.webContents, origin)
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  const js = expression => window.webContents.executeJavaScript(expression, true)
  const check = () => js('(' + metrics + ')()')
  const load = async () => {
    await window.loadURL(origin + '/')
    await window.webContents.insertCSS(caption)
  }
  await load()
  assert.equal(window.getTitle(), title)
  assert.equal(await js("document.querySelector('[data-menu=file]').textContent.trim()"), 'Файл')
  let minText = Infinity, minGlyph = Infinity
  for (const theme of themes) {
    await js(theme === 'default' ? "document.documentElement.removeAttribute('data-theme')"
      : 'document.documentElement.dataset.theme=' + JSON.stringify(theme))
    const report = await check()
    assert.equal(report.title, title)
    assert.equal(report.name, title)
    assert.equal(report.paths, 2)
    assert.equal(report.iconWidth, 16)
    assert.equal(report.iconHeight, 16)
    assert.equal(report.hidden, 'true')
    assert.equal(report.draggable, 'drag')
    assert.equal(report.clickable, 'no-drag')
    assert.equal(report.select, 'none')
    assert.equal(report.menuStartsAfterBrand, true)
    assert(report.textContrast >= 4.5 && report.markContrast.every(value => value >= 4.5),
      theme + ' poor contrast: ' + JSON.stringify(report))
    minText = Math.min(minText, report.textContrast)
    minGlyph = Math.min(minGlyph, ...report.markContrast)
    if (['ny27', 'engine-dj', 'light'].includes(theme)) await captureCurrentCaption(theme, report.rgb)
  }

  await js("document.querySelector('[data-menu=file]').click()")
  assert(await js("!!document.querySelector('.menu__panel [role=menuitem]')"), 'a menu trigger still works')
  await js("window.dispatchEvent(new KeyboardEvent('keydown',{key:'B',code:'KeyB',ctrlKey:true,shiftKey:true,bubbles:true}));true")
  assert.deepEqual(await js("(() => {const a=document.querySelector('#app');const s=getComputedStyle(a,'::before'); return {shown:!!document.querySelector('.menubar'),content:s.content,drag:s.getPropertyValue('app-region')};})()"),
    { shown: false, content: JSON.stringify(title), drag: 'drag' })
  await js("const changes=JSON.parse(localStorage.getItem('ozldmx.appearance'));changes.lang='en';changes.theme='light';localStorage.setItem('ozldmx.appearance',JSON.stringify(changes));")
  await load()
  assert.equal(await js("document.querySelector('[data-menu=file]').textContent.trim()"), 'File')
  assert.equal((await check()).name, title)
  assert.equal(localWrites, 0)
  console.log(JSON.stringify({ pass: true, title, themes: themes.length, minimumText: Number(minText.toFixed(2)),
    minimumGlyph: Number(minGlyph.toFixed(2)), hiddenWindow: true, width: 16, locale: ['ru', 'en'],
    originalMenuClickable: true, fallbackDraggable: true, noDeviceTraffic: true }))
}

app.whenReady().then(run).catch(error => {
  console.error(error.stack || error.message)
  process.exitCode = 1
}).finally(async () => {
  if (window && !window.isDestroyed()) window.destroy()
  await new Promise(resolve => { server.close(resolve); server.closeAllConnections() })
  app.exit(process.exitCode ?? 0)
})
