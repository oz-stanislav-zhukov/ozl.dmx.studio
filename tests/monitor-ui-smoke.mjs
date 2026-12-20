// node tests/monitor-ui-smoke.mjs /isolated/vite/dist [/artifacts]
// Launches a headless browser with a disposable profile. Never opens a show or uses SSH.
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'

const dist = await fs.realpath(process.argv[2])
const screenshotDir = process.argv[3] && path.resolve(process.argv[3])
if (screenshotDir) await fs.mkdir(screenshotDir, { recursive: true })
const template = JSON.parse(await fs.readFile(new URL('./installed-060-status.json', import.meta.url), 'utf8'))
const slots = [...template.frames['1']]
slots[0] = 38
slots[1] = 0
slots[2] = 128
slots[3] = 255
slots[4] = 1
slots[5] = 192
slots[23] = 255 // R
slots[24] = 255 // G
slots[25] = 255 // B
slots[26] = 255 // W
slots[27] = 255 // Not an RGB channel: laserRed1.
slots[511] = 173
const fixture = {
  ...template, running: false, error: '',
  frames: { '1': slots, '7': [0, null, 91] },
}
const nextLevels = [...slots]
nextLevels[0] = 224
nextLevels[1] = 255
nextLevels[2] = 0
nextLevels[3] = null
const refreshedLevels = { ...fixture, frames: { ...fixture.frames, '1': nextLevels } }
const liveMix = {
  ...fixture,
  running: true,
  config: { ...fixture.config, musicMode: 'hybrid', audioGateDB: -60, followDeck: true },
  audio: {
    source: 'Engine master tap', state: 'listening', available: true, enabled: true, ageMs: 45,
    dbFS: -29, level: .61, bass: .4, mid: .27, high: .26, hit: .8,
    pulse: { bpm: 198, confidence: .99 },
  },
  clock: { source: 'deck', sourceOrigin: 'local', deck: 1, playing: true, bpm: 127.6, beat: 0 },
  showDirector: { stage: 'drop', trigger: 'downbeat_attack' },
}
const faultText = 'FTDI write timeout: synthetic adapter error ' + 'read-only-fixture'.repeat(14)
let mode = 'loading'
let allowInitial
let finishStale
const initial = new Promise(resolve => { allowInitial = resolve })
const stalled = new Promise(resolve => { finishStale = resolve })
const writes = []
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff': 'font/woff', '.woff2': 'font/woff2' }
const mock = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1').pathname
  const send = (type, bytes, code = 200) => { res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' }); res.end(bytes) }
  const json = value => send('application/json', JSON.stringify(value))
  try {
    if (!['GET', 'HEAD'].includes(req.method)) { writes.push(url); return send('text/plain', 'Read-only fixture', 405) }
    if (url === '/api/status') {
      await initial
      if (mode === 'offline') return send('text/plain', 'Fixture offline', 503)
      if (mode === 'empty') return json({ ...fixture, frames: {}, config: { ...fixture.config, outputs: [], patch: [] } })
      if (mode === 'stale') {
        await stalled
        if (res.destroyed) return
      }
      if (mode === 'silent') return json({ ...liveMix, audio: { ...liveMix.audio, state: 'silent', dbFS: -72 } })
      if (mode === 'fallback') return json({ ...liveMix, clock: { source: 'manual', bpm: 120, playing: false } })
      if (mode === 'fault') return json({ ...liveMix, running: false, error: faultText })
      if (mode === 'signal') return json(liveMix)
      if (mode === 'levels') return json(refreshedLevels)
      return json(fixture)
    }
    if (url === '/api/info') return json({ version: 'monitor-fixture' })
    if (url === '/api/profiles') return json([])
    const f = url === '/' ? 'index.html' : /^\/assets\/[A-Za-z0-9_.-]+$/.test(url) ? url.slice(1) : null
    if (!f) return send('text/plain', 'Not in fixture', 404)
    const file = await fs.realpath(path.join(dist, f))
    if (!file.startsWith(dist + path.sep)) return send('text/plain', '', 403)
    return send(mime[path.extname(file)] || 'application/octet-stream', await fs.readFile(file))
  } catch { if (!res.headersSent) send('text/plain', 'Fixture request failed', 500) }
})
await new Promise((resolve, reject) => { mock.once('error', reject); mock.listen(0, '127.0.0.1', resolve) })
const origin = 'http://127.0.0.1:' + mock.address().port

const tmp = await fs.realpath(os.tmpdir())
const profile = await fs.mkdtemp(path.join(tmp, 'ozl-monitor-ui-'))
const defaultEdge = path.join(process.env['ProgramFiles(x86)'] || 'C:/Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe')
const child = spawn(process.env.OZL_TEST_CHROMIUM || defaultEdge, [
  '--headless', '--disable-gpu', '--disable-background-networking', '--disable-sync', '--disable-extensions',
  '--disable-component-update', '--no-default-browser-check', '--no-first-run', '--remote-debugging-address=127.0.0.1',
  '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank',
], { windowsHide: true, stdio: 'ignore' })
const exited = new Promise(resolve => child.once('close', resolve))
const errors = []
child.on('error', error => errors.push(error.message))

let socket, next = 0
const pending = new Map()
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
async function until(check, title) {
  for (let i = 0; i < 120; i++) { if (await check()) return; await wait(60) }
  throw Error('Timed out: ' + title)
}
function send(method, params = {}) {
  const id = ++next
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(id); reject(Error('CDP timeout: ' + method)) }, 5000)
    pending.set(id, (result, error) => { clearTimeout(timer); error ? reject(Error(error.message)) : resolve(result) })
    socket.send(JSON.stringify({ id, method, params }))
  })
}
async function js(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)
  return r.result.value
}
const el = selector => 'document.querySelector(' + JSON.stringify(selector) + ')'
const selectorReady = key => until(() => js('!!' + el(key)), key)
const click = selector => js(el(selector) + '.click()')
async function select(selector, value) {
  await js(el(selector) + '.scrollIntoView({block:"center",behavior:"instant"})')
  await wait(70)
  await click(selector)
  await selectorReady('.ui-select-menu')
  await js('Array.from(document.querySelectorAll(".ui-select-menu [role=option]")).find(item => item.textContent.trim() === ' + JSON.stringify(value) + ').click()')
}
const viewport = (width, height) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
const reason = name => until(() => js(el('.monitor-readout__cause') + '?.dataset.reason === ' + JSON.stringify(name)), 'reason ' + name)
const readout = () => js(el('.monitor-readout') + '?.innerText')
async function assertSlotPalette() {
  const result = await js(`(() => {
    const root = document.documentElement
    const originalTheme = root.getAttribute('data-theme')
    const sample = [2, 5, 1, 3, 6, 4]
    const palette = ['default', 'light', 'ny27', 'emerald', 'night-blue', 'par8dj', 'engine-dj', 'mono', 'copper', 'phosphor', 'paper']
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
    const cell = index => document.querySelector('.monitor-slots__cell[data-address="' + index + '"]')
    const color = css => {
      ctx.clearRect(0, 0, 1, 1)
      ctx.fillStyle = css
      ctx.fillRect(0, 0, 1, 1)
      return Array.from(ctx.getImageData(0, 0, 1, 1).data).slice(0, 3)
    }
    const rgb = n => color(getComputedStyle(cell(n)).backgroundColor)
    const delta = (from, to) => Math.hypot(...from.map((a, i) => a - to[i]))
    const linear = v => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
    const light = p => .2126 * linear(p[0]) + .7152 * linear(p[1]) + .0722 * linear(p[2])
    const ratio = (a, b) => (Math.max(a, b) + .05) / (Math.min(a, b) + .05)
    try {
      return {
        tags: [24, 25, 26, 27, 28].map(i => cell(i).dataset.tone ?? null),
        themes: palette.map(theme => {
          if (theme === 'default') root.removeAttribute('data-theme')
          else root.setAttribute('data-theme', theme)
          const neutral = rgb(2)
          const distances = sample.map(n => delta(rgb(n), neutral))
          const roles = [24, 25, 26, 27].map(n => rgb(n).join(','))
          const all = [...document.querySelectorAll('.monitor-slots__cell[data-state="value"]')].flatMap(el => {
            const bg = light(color(getComputedStyle(el).backgroundColor))
            return [...el.querySelectorAll('.monitor-slots__value, .monitor-slots__address, .monitor-slots__name')]
              .map(text => ratio(bg, light(color(getComputedStyle(text).color))))
          })
          return { theme, distances, distinctRoles: new Set(roles).size, contrast: Math.min(...all) }
        }),
      }
    } finally {
      if (originalTheme === null) root.removeAttribute('data-theme')
      else root.setAttribute('data-theme', originalTheme)
    }
  })()`)
  assert.deepEqual(result.tags, ['red', 'green', 'blue', 'white', null])
  for (const item of result.themes) {
    const d = item.distances
    assert.equal(d[0], 0)
    assert.ok(d[1] >= 0 && d[2] > d[1] && d[3] > d[2] && d[4] > d[3] && d[5] > d[4] && d[5] > 35, JSON.stringify(item))
    assert.ok(Math.abs(d[3] / d[5] - 128 / 255) < .045, JSON.stringify(item))
    assert.equal(item.distinctRoles, 4, JSON.stringify(item))
    assert.ok(item.contrast >= 4.5, JSON.stringify(item))
  }
  console.log('Channel contrast min across 11 themes: ' + Math.min(...result.themes.map(x => x.contrast)).toFixed(2) + ':1')
}
async function activateDetails() {
  const summary = el('.monitor-readout__details summary')
  await js(summary + '.focus({ preventScroll: true })')
  assert(await js('document.activeElement === ' + summary))
  const enter = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 }
  await send('Input.dispatchKeyEvent', { ...enter, type: 'keyDown', text: '\r', unmodifiedText: '\r' })
  await send('Input.dispatchKeyEvent', { ...enter, type: 'keyUp' })
}
async function shot(name) {
  if (!screenshotDir) return
  await js('document.fonts.ready.then(() => true)')
  await wait(175)
  const png = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  await fs.writeFile(path.join(screenshotDir, name + '.png'), Buffer.from(png.data, 'base64'))
}
async function openMonitor(label) {
  const rail = '.rail__btn[aria-label="' + label + '"]'
  await selectorReady(rail)
  await click(rail)
  await selectorReady('.studio-monitor')
}
const noOverflow = () => js("(()=>{const m=document.querySelector('.main__body'), c=document.querySelector('.studio-monitor');return m.scrollWidth<=m.clientWidth+1&&c.getBoundingClientRect().right<=innerWidth})()")
try {
  let devtools
  await until(async () => {
    try { devtools = (await fs.readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).split(/\r?\n/)[0]; return !!devtools }
    catch { return false }
  }, 'Headless browser')
  const pages = await (await fetch('http://127.0.0.1:' + devtools + '/json/list')).json()
  socket = new WebSocket(pages.find(page => page.type === 'page').webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject })
  socket.onmessage = e => {
    const msg = JSON.parse(e.data)
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg.result, msg.error); pending.delete(msg.id) }
    if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.text)
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'warning') {
      const strings = msg.params.args.map(v => v.value || '').join(' ')
      if (/Not found|Missing required prop/.test(strings)) errors.push(strings)
    }
  }
  await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable')
  await send('Network.setBlockedURLs', { urls: ['https://*', 'http://*.invalid/*'] })
  await viewport(1366, 768)
  await send('Page.navigate', { url: origin })
  await openMonitor('Монитор')
  await selectorReady('.monitor-stage__loading')
  await reason('loading')
  assert(!/\d+ BPM/.test(await readout()))
  assert(await js("document.querySelector('.monitor-stage__surface').getAttribute('aria-busy')==='true'"))
  mode = 'live'; allowInitial()
  await selectorReady('.monitor-slots__cell[data-address="1"][data-value="38"]')
  assert.equal(await js("document.querySelectorAll('.monitor-stage__pin').length"), 2)
  assert.equal(await js("document.querySelectorAll('.monitor-channels__group').length"), 2)
  assert.equal(await js("document.querySelectorAll('.monitor-slots__cell').length"), 33)
  assert(await js("document.querySelector('.monitor-slots__cell[data-address=\"2\"]').dataset.state==='zero'"))
  await assertSlotPalette()
  const sampledShade = index => js("getComputedStyle(document.querySelector('.monitor-slots__cell[data-address=\"" + index + "\"]')).backgroundColor")
  const beforeLiveTint = await sampledShade(1)
  const neutralTint = await sampledShade(2)
  mode = 'levels'
  await selectorReady('.monitor-slots__cell[data-address="1"][data-value="224"]')
  assert.notEqual(await sampledShade(1), beforeLiveTint)
  assert.notEqual(await sampledShade(2), neutralTint)
  assert.equal(await sampledShade(3), neutralTint)
  assert(await js("(() => { const cell = document.querySelector('.monitor-slots__cell[data-address=\"4\"]'); return cell.dataset.state === 'missing' && getComputedStyle(cell).borderStyle === 'dashed' && !cell.querySelector('.monitor-slots__meter'); })()"))
  mode = 'live'
  await selectorReady('.monitor-slots__cell[data-address="1"][data-value="38"]')
  assert(await js("document.querySelector('.monitor-channels__note').innerText.includes('расчётный кадр')"))
  assert(await noOverflow())
  const desktop = await js("(()=>{const s=document.querySelector('.monitor-stage').getBoundingClientRect(),f=document.querySelector('.monitor-fixtures').getBoundingClientRect(),m=document.querySelector('.studio-monitor').getBoundingClientRect();return { h:s.height,w:m.width,sideBySide:f.x>s.x+s.width-1} })()")
  assert(desktop.sideBySide && desktop.h < 285 && desktop.w > 1200, JSON.stringify(desktop))
  await click('.monitor-stage__pin:nth-child(2)')
  await selectorReady('.monitor-fixtures__row:nth-child(2)[aria-pressed="true"]')
  await shot('monitor-1366')
  mode = 'signal'
  await reason('trigger')
  assert.match(await readout(), /Мастер-микс Numark/)
  assert.match(await readout(), /127,6 BPM/)
  assert.match(await readout(), /Numark, дека 1/)
  assert.match(await readout(), /Включён/)
  assert.match(await readout(), /Атака на первой доле/)
  assert.doesNotMatch(await readout(), /198|confidence|уверенность/i)
  assert(await js("!document.querySelector('.monitor-readout__details').open"))
  await shot('monitor-signal-1366')
  await activateDetails()
  await until(() => js("document.querySelector('.monitor-readout__details').open"), 'technical details opened by Enter')
  assert.match(await readout(), /-29 dBFS|-29,0 dBFS/)
  assert.match(await readout(), /не подтверждает доставку/)
  await activateDetails()
  await until(() => js("!document.querySelector('.monitor-readout__details').open"), 'technical details closed by Enter')
  mode = 'live'
  await until(() => js("document.querySelector('.monitor-channels__note').innerText.includes('расчётный кадр')"), 'baseline preview restored')
  await click('[data-testid="monitor-mode-full"]')
  await selectorReady('.monitor-slots__cell[data-address="512"][data-value="173"]')
  const allAddresses = await js("[...document.querySelectorAll('.monitor-slots--full .monitor-slots__address')].map(e => e.textContent)")
  assert.deepEqual(allAddresses, Array.from({ length: 512 }, (_, i) => String(i + 1).padStart(3, '0')))
  assert.equal(await js("document.querySelectorAll('.monitor-channels__controls .ui-select-trigger').length"), 1)
  assert.equal(await js("!!document.querySelector('[data-testid=\"monitor-range\"]')"), false)
  assert(await noOverflow())
  await js(el('.monitor-channels') + '.scrollIntoView({block:"start"})')
  await shot('monitor-levels-all-1366')
  await viewport(375, 667)
  assert(await noOverflow())
  await js(el('.monitor-channels') + '.scrollIntoView({block:"start"})')
  await shot('monitor-full-375')
  const tail = el('.monitor-slots__cell[data-address="512"]')
  await js(tail + '.scrollIntoView({block:"center",behavior:"instant"})')
  assert(await js(`(() => {
    const tail = ${tail}.getBoundingClientRect()
    const scroll = document.querySelector('.main__body')
    return scroll.scrollTop > 0 && tail.top < innerHeight && tail.bottom > 0 && tail.left >= 0 && tail.right <= innerWidth
  })()`))
  await select('[data-testid="monitor-universe"]', '7')
  await selectorReady('.monitor-slots__cell[data-address="3"][data-value="91"]')
  assert.equal(await js("document.querySelectorAll('.monitor-slots__cell').length"), 512)
  assert(await js("document.querySelector('.monitor-slots__cell[data-address=\"1\"]').dataset.state==='zero' && document.querySelector('.monitor-slots__cell[data-address=\"2\"]').dataset.state==='missing' && document.querySelector('.monitor-slots__cell[data-address=\"512\"]').dataset.state==='missing'"))
  await click('[data-testid="monitor-mode-patched"]')
  await until(() => js("document.querySelector('.monitor-channels .studio-monitor__empty')?.innerText.includes('нет назначенных каналов')"), 'Unpatched universe')
  await click('.monitor-fixtures__row:nth-child(1)')
  await selectorReady('.monitor-slots__cell[data-address="1"][data-value="38"]')
  await js(el('.studio-monitor') + '.scrollIntoView({block:"start"})')
  await shot('monitor-375')
  mode = 'silent'
  await reason('inputSilent')
  assert.match(await readout(), /Проверь воспроизведение и порог/)
  await shot('monitor-silence-375')
  mode = 'fallback'
  await reason('clockFallback')
  assert.match(await readout(), /120 BPM/)
  assert.match(await readout(), /Резерв из «Пульта»/)
  mode = 'fault'
  await reason('outputError')
  assert.match(await readout(), /FTDI write timeout/)
  assert.match(await readout(), /Остановлен/)
  assert(await noOverflow())
  assert(await js(`(() => {
    const items = [...document.querySelectorAll('.monitor-readout__cell')].map(x => x.getBoundingClientRect());
    const d = document.querySelector('.monitor-readout__details summary').getBoundingClientRect();
    return items.length === 4 && items[0].top === items[1].top && items[2].top === items[3].top &&
      items[2].top > items[0].bottom - 1 && items.every(x => x.left >= 0 && x.right <= innerWidth) && d.height >= 43;
  })()`))
  await shot('monitor-error-375')
  await activateDetails()
  assert(await js("document.querySelector('.monitor-readout__details').open"))
  assert(await noOverflow())
  assert.match(await readout(), /Текст ошибки/)
  await activateDetails()
  mode = 'signal'
  await reason('trigger')
  mode = 'stale'
  await reason('stale')
  assert.doesNotMatch(await readout(), /127,6 BPM|Мастер-микс|Включён|Атака на первой доле/)
  assert.match(await readout(), /Старые уровни и BPM скрыты/)
  mode = 'offline'
  finishStale()
  await until(() => js("document.querySelectorAll('.monitor-slots__cell[data-state=missing]').length===33"), 'Offline shows no fabricated zeroes')
  assert(await js("document.querySelector('.monitor-channels__note').innerText.includes('старые значения не показываются')"))
  mode = 'empty'
  await reason('noRoutes')
  assert.match(await readout(), /Проверь маршрут в разделе «Выходы»/)
  await until(() => js("document.querySelector('.monitor-channels .studio-monitor__empty')?.innerText.includes('Нет юниверсов')"), 'Empty setup')
  mode = 'live'
  await js("localStorage.setItem('ozldmx.appearance',JSON.stringify({theme:'light',lang:'en'}))")
  await send('Page.reload')
  await openMonitor('Monitor')
  await selectorReady('.monitor-slots__cell[data-address="33"]')
  assert(await js("document.querySelector('#monitor-stage-title').innerText==='Stage layout'"))
  assert.match(await readout(), /Audio source/)
  assert.match(await readout(), /DMX output/)
  assert(await js("(()=>{const s=getComputedStyle(document.querySelector('.monitor-stage__surface'));return s.backgroundColor!==s.getPropertyValue('--color-wave-bg').trim()&&getComputedStyle(document.documentElement).colorScheme==='light'})()"))
  assert(await noOverflow())
  await shot('monitor-light-375')
  await viewport(1366, 768)
  await js(el('.monitor-channels') + '.scrollIntoView({block:"start"})')
  await shot('monitor-levels-light-1366')
  assert.deepEqual(writes, [])
  assert.deepEqual(errors, [])
  console.log('Monitor production smoke passed (1366×768, 375×667): ' + JSON.stringify(desktop) +
    '; keyboard details, signal/BPM provenance, stale/quiet/error/route states, proportional 0–255 tints, all 512 at once, RU/EN; zero writes.')
} finally {
  allowInitial()
  finishStale()
  if (socket?.readyState === WebSocket.OPEN) { try { await send('Browser.close') } catch {} socket.close() }
  if (child.exitCode === null && child.signalCode === null) child.kill()
  await Promise.race([exited, wait(1500)])
  mock.closeAllConnections()
  await new Promise(resolve => mock.close(resolve))
  const real = await fs.realpath(profile)
  if (path.dirname(real) === tmp && path.basename(real).startsWith('ozl-monitor-ui-')) {
    await fs.rm(real, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 })
  }
}
