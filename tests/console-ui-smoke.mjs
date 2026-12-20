// Offline console browser test; never serves or forwards anything outside the local mock.
// node tests/console-ui-smoke.mjs <isolated vite outDir> [screenshots folder]
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import { createServer } from 'node:http'
import os from 'node:os'
import path from 'node:path'

const [, , distArg, shots] = process.argv
if (!distArg) throw Error('Pass the isolated Vite output directory')
const dist = await fs.realpath(distArg)
if (shots) await fs.mkdir(shots, { recursive: true })
const config = {
  outputs: [], patch: [], intensity: 255, red: 255, green: 255, blue: 255, white: 92,
  pan: 9728, tilt: 9728, width: 0, height: 0, bpm: 155, speed: 1, phraseBeats: 0,
  effect: 'Circle', followDeck: true, midiClock: false,
  smokeArmed: false, smokeLevel: 20, smokeInterval: 30, smokeDuration: 2,
}
const status = { config, profiles: {}, running: false }
const errors = []
const flash = []
const controlWrites = []
let writesAllowed = false
let allowAutoMockWrites = false
let rejectConfigure = false
let statusOffline = false
let polls = 0
const mime = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.woff': 'font/woff', '.woff2': 'font/woff2' }
const server = createServer(async (req, res) => {
  const pathname = new URL(req.url, 'http://127.0.0.1').pathname
  const send = (code, type, value) => {
    res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' })
    res.end(value)
  }
  const json = (data, code = 200) => send(code, 'application/json', JSON.stringify(data))
  try {
    if (req.method !== 'GET') {
      if ((writesAllowed || allowAutoMockWrites) && req.method === 'POST' && pathname === '/api/action') {
        const chunks = []
        for await (const chunk of req) chunks.push(chunk)
        const action = JSON.parse(Buffer.concat(chunks).toString())
        if (writesAllowed && action.action === 'flash' && typeof action.held === 'boolean') {
          flash.push(action.held)
          return json({})
        }
        if (allowAutoMockWrites && action.action === 'stop') {
          controlWrites.push(action)
          status.running = false
          return json(status)
        }
        if (allowAutoMockWrites && action.action === 'configure' && action.config && typeof action.config === 'object') {
          controlWrites.push(action)
          if (rejectConfigure) return json({ error: 'Mock configure rejected' }, 409)
          if (status.running && Object.hasOwn(action.config, 'studioAuto')) {
            return json({ error: 'Stop output before changing light control' }, 409)
          }
          Object.assign(config, action.config)
          status.studioAutoV1 = config.studioAuto
            ? { enabled: true, masterCap: Math.min(config.intensity, 180) }
            : { enabled: false }
          return json(status)
        }
      }
      errors.push('Unexpected write: ' + req.method + ' ' + pathname)
      return json({ error: 'Mock action refused' }, 405)
    }
    if (pathname === '/api/status') {
      polls++
      return statusOffline ? json({ error: 'Mock status offline' }, 503) : json(status)
    }
    if (pathname === '/api/info') return json({ version: 'Offline console QA' })
    if (pathname === '/api/profiles') return json([])
    const relative = pathname === '/' ? 'index.html' : /^\/assets\/[A-Za-z0-9_.-]+$/.test(pathname) ? pathname.slice(1) : null
    if (!relative) return json({}, 404)
    const file = await fs.realpath(path.join(dist, relative))
    if (path.dirname(file) !== dist && path.dirname(file) !== path.join(dist, 'assets')) return json({}, 404)
    return send(200, mime[path.extname(file)] || 'application/octet-stream', await fs.readFile(file))
  } catch {
    if (!res.headersSent) return json({}, 404)
  }
})
await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
const origin = 'http://127.0.0.1:' + server.address().port
const tmp = await fs.realpath(os.tmpdir())
const profile = await fs.mkdtemp(path.join(tmp, 'ozl-console-'))
const edge = process.env.OZL_QA_EDGE || path.join(process.env['ProgramFiles(x86)'] || 'C:/Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe')
const browser = spawn(edge, [
  '--headless', '--disable-gpu', '--disable-extensions', '--disable-sync', '--disable-background-networking',
  '--disable-component-update', '--no-first-run', '--no-default-browser-check',
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1',
  '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank',
], { windowsHide: true, stdio: 'ignore' })
const exited = new Promise(resolve => browser.once('exit', resolve))
browser.on('error', error => errors.push(error.message))
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const pending = new Map()
let id = 0
let ws
async function until(check, title) {
  for (let i = 0; i < 100; i++) {
    const value = await check()
    if (value) return value
    await wait(45)
  }
  throw Error('Timed out: ' + title)
}
function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const key = ++id
    const timer = setTimeout(() => { pending.delete(key); reject(Error('CDP timeout: ' + method)) }, 5000)
    pending.set(key, msg => { clearTimeout(timer); msg.error ? reject(Error(msg.error.message)) : resolve(msg.result) })
    ws.send(JSON.stringify({ id: key, method, params }))
  })
}
async function js(expression) {
  const reply = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (reply.exceptionDetails) throw Error(reply.exceptionDetails.exception?.description || reply.exceptionDetails.text)
  return reply.result.value
}
const $ = selector => 'document.querySelector(' + JSON.stringify(selector) + ')'
const click = selector => js($(selector) + '.click()')
const viewport = (width, height, mobile = false) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile })
const key = (type, name, code, vk) => send('Input.dispatchKeyEvent', { type, key: name, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk })
const shot = async name => {
  if (!shots) return
  await js('document.fonts.ready.then(() => true)')
  await wait(180)
  const image = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  await fs.writeFile(path.join(shots, name + '.png'), Buffer.from(image.data, 'base64'))
}
async function openConsole(label = 'Пульт') {
  const rail = '.rail__btn[aria-label="' + label + '"]'
  await until(() => js('!!' + $(rail)), 'console rail')
  await click(rail)
  await until(() => js('!!' + $('.console-surface')), 'console surface')
}
function layout() {
  const surface = document.querySelector('.console-surface')
  const sections = [...surface.querySelectorAll('.console-bank')]
  const rect = node => node.getBoundingClientRect()
  const box = rect(surface)
  const controls = [...surface.querySelectorAll('.ui-input, .ui-switch, .ui-select-trigger, .studio-fader, .smoke-btn')]
  const out = controls.filter(node => rect(node).left < box.left || rect(node).right > box.right)
  const aligned = sections.every(section => {
    const start = [...section.querySelectorAll('.console-row')].map(row => rect(row.children[1]).left)
    return Math.max(...start) - Math.min(...start) < 1
  })
  return {
    rows: sections.map(section => section.querySelectorAll('.console-row').length),
    twoColumns: Math.abs(rect(sections[0]).top - rect(sections[1]).top) < .5,
    aligned, out: out.length, left: box.left, right: box.right, width: innerWidth,
    height: box.height, bottom: box.bottom, viewportHeight: innerHeight,
    smokeIntegrated: sections[3].contains(surface.querySelector('.smoke-btn')),
    maxControlWidth: Math.max(...controls.map(node => rect(node).width)),
    minFaderHeight: Math.min(...Array.from(surface.querySelectorAll('input[type=range]'), node => rect(node).height)),
    faderCount: surface.querySelectorAll('input[type=range]').length,
  }
}
function minimumContrast() {
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  const rgb = (color) => {
    ctx.clearRect(0, 0, 1, 1)
    ctx.fillStyle = color
    ctx.fillRect(0, 0, 1, 1)
    return Array.from(ctx.getImageData(0, 0, 1, 1).data)
  }
  const lum = color => color.slice(0, 3).map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
    .reduce((acc, v, i) => acc + v * [.2126, .7152, .0722][i], 0)
  const nodes = [...document.querySelectorAll(
    '.console-bank h2, .console-row > .field-row__label, .console-row > .field-row__value, .console-smoke-manual__hint, ' +
    '.console-automation h2, .console-automation__state, .console-automation p, .console-clock',
  )]
  return Math.min(...nodes.map(node => {
    const foreground = lum(rgb(getComputedStyle(node).color))
    const background = lum(rgb(getComputedStyle(node.closest('.console-bank, .console-automation')).backgroundColor))
    return (Math.max(foreground, background) + .05) / (Math.min(foreground, background) + .05)
  }))
}

try {
  const port = await until(async () => {
    try { return (await fs.readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).split(/\r?\n/)[0] } catch { return null }
  }, 'Edge')
  const pages = await fetch('http://127.0.0.1:' + port + '/json/list').then(res => res.json())
  ws = new WebSocket(pages.find(page => page.type === 'page').webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject })
  ws.onmessage = event => {
    const msg = JSON.parse(event.data)
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id) }
    if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.text)
    if (msg.method === 'Fetch.requestPaused') {
      const { requestId, request } = msg.params
      if (new URL(request.url).origin === origin) {
        void send('Fetch.continueRequest', { requestId }).catch(e => errors.push(e.message))
      } else {
        errors.push('Non-mock request: ' + request.url)
        void send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }).catch(e => errors.push(e.message))
      }
    }
  }
  await send('Page.enable')
  await send('Runtime.enable')
  await send('Fetch.enable', { patterns: [{ urlPattern: 'http*://*' }] })
  await viewport(1920, 1040)
  await send('Page.navigate', { url: origin })
  await openConsole()
  await until(() => js($('[data-channel=white]') + ".value==='92'"), 'mock config loaded')
  await until(() => js($('.console-automation') + ".dataset.owner==='legacy'"), 'older helper explicitly identified')
  assert(await js($('#console-studio-auto') + '.disabled'))
  assert(!(await js($('[data-channel=red]') + '.disabled')))
  let grid = await js('(' + layout + ')()')
  assert.deepEqual(grid.rows, [5, 5, 5, 4])
  assert(grid.twoColumns && grid.aligned && grid.smokeIntegrated && grid.faderCount === 10 && grid.height < 560)
  assert.equal(grid.out, 0)
  assert(await js($('.smoke-btn') + '.disabled'))
  await shot('console-desktop')

  await viewport(1366, 768)
  assert((await js('(' + layout + ')()')).twoColumns)
  assert(await js('(' + minimumContrast + ')()') >= 4.5)
  await shot('console-laptop')
  assert.deepEqual(await js(`Array.from(document.querySelectorAll('.studio-console input[type=range]')).map(i => [i.dataset.channel, +i.min, +i.max, +i.step, !!i.getAttribute('aria-label')])`), [
    ['intensity', 0, 255, 1, true], ['red', 0, 255, 1, true], ['green', 0, 255, 1, true], ['blue', 0, 255, 1, true], ['white', 0, 255, 1, true],
    ['pan', 0, 65535, 1, true], ['tilt', 0, 65535, 1, true], ['width', 0, 32767, 1, true], ['height', 0, 32767, 1, true], ['smoke', 0, 255, 1, true],
  ])
  assert.deepEqual(await js(`Array.from(document.querySelectorAll('.studio-console input[type=number]')).map(i => [+i.min, +i.max, +i.step, !!i.getAttribute('aria-label')])`), [
    [20, 300, 1, true], [1, 64, 1, true], [0, 256, 1, true], [1, 3600, 1, true], [0, 60, .1, true],
  ])
  await js($('[data-channel=blue]') + '.focus()')
  await key('rawKeyDown', 'ArrowLeft', 'ArrowLeft', 37)
  await key('keyUp', 'ArrowLeft', 'ArrowLeft', 37)
  assert.equal(await js($('[data-channel=blue]') + ".closest('.console-row').querySelector('.field-row__value').textContent.trim()"), '254')
  assert.equal(await js("getComputedStyle(document.querySelector('.color-chip')).backgroundColor"), 'rgb(255, 255, 254)')
  assert(await js("document.activeElement.matches(':focus-visible')"))
  assert(await js("getComputedStyle(document.activeElement).outlineWidth==='2px'"))
  assert(await js("getComputedStyle(document.querySelector('.console-row__label, .console-row .field-row__label')).userSelect==='none'"))
  assert(await js("getComputedStyle(document.querySelector('.console-row input[type=number]')).userSelect==='text'"))
  await click('button[aria-label="Эффект"]')
  assert.equal(await js("document.querySelectorAll('body > .ui-select-menu [role=option]').length"), 4)
  await js("Array.from(document.querySelectorAll('.ui-select-menu [role=option]')).find(i=>i.textContent.trim()==='Static').click()")
  assert.equal(await js($('button[aria-label="Эффект"]') + '.innerText.trim()'), 'Static')

  // A draft can arm the switch, but only the mock committed status may arm the button.
  await click('input[aria-label="Разрешить дым"]')
  status.running = true
  const before = polls
  await until(() => polls > before, 'running mock status read')
  assert(await js($('.smoke-btn') + '.disabled'))
  assert.deepEqual(flash, [])
  config.smokeArmed = true
  writesAllowed = true
  await until(() => js('!' + $('.smoke-btn') + '.disabled'), 'mock arm received')
  await click('.smoke-btn')
  await wait(50)
  assert.deepEqual(flash, [], 'a click is never a hold')
  await js($('.smoke-btn') + '.focus()')
  await key('rawKeyDown', ' ', 'Space', 32)
  await until(() => flash.at(-1) === true, 'mock smoke hold')
  assert(await js("!!document.querySelector('.smoke-btn--held')"))
  await key('keyUp', ' ', 'Space', 32)
  await until(() => flash.at(-1) === false, 'mock smoke release')
  await key('rawKeyDown', 'Enter', 'Enter', 13)
  await until(() => flash.at(-1) === true, 'mock smoke hold before blur')
  await js("window.dispatchEvent(new Event('blur'))")
  await until(() => flash.at(-1) === false, 'mock smoke release on blur')
  assert(!(await js("!!document.querySelector('.smoke-btn--held')")))
  writesAllowed = false
  status.running = false
  config.smokeArmed = false
  await until(() => js($('.smoke-btn') + '.disabled'), 'mock disabled again')

  // Separate opt-in/pending/applied; all captured POSTs go to this loopback fixture.
  const autoSwitch = '#console-studio-auto'
  const mode = '.console-automation'
  const hint = '#console-auto-hint'
  const apply = '.show-toolbar > button:first-of-type'
  const blackout = '.show-toolbar__blackout'
  const master = '[data-channel=intensity]'
  const red = '[data-channel=red]'
  const timing = '.console-bank--timing'
  const ownerIs = name => js($(mode) + '.dataset.owner===' + JSON.stringify(name))
  const hintIs = text => js($(hint) + '.textContent.includes(' + JSON.stringify(text) + ')')
  const toggleAuto = async () => {
    await js($(autoSwitch) + '.focus()')
    await key('rawKeyDown', ' ', 'Space', 32)
    await key('keyUp', ' ', 'Space', 32)
  }
  const allDelegated = () => js(`Array.from(document.querySelectorAll(
    '.console-bank--master input, .console-bank--motion :is(input,button), .console-bank--timing :is(input,button)',
  )).every(control => control.disabled)`)

  await click('.show-toolbar > button:last-of-type')
  status.capabilities = { studioAuto: 1 }
  config.studioAuto = false
  status.clock = { source: 'deck', sourceOrigin: 'local', deck: 1, playing: true, bpm: 137.5, beat: 0 }
  await until(() => ownerIs('manual'), 'new helper, manual applied')
  await toggleAuto()
  await until(() => js($(autoSwitch) + '.checked'), 'switch stages Auto with Space')
  assert(await ownerIs('manual'))
  assert(!(await allDelegated()))
  assert(await hintIs('Пока действуют ручные настройки'))
  assert.deepEqual(controlWrites, [], 'toggle never writes')

  status.running = true
  await until(() => hintIs('Черновик сохранён'), 'running interlocks a previously staged handoff')
  assert(await js($(autoSwitch) + '.disabled'))
  await click(apply)
  await wait(140)
  assert.deepEqual(controlWrites, [], 'stopped-only guard runs before a POST')
  allowAutoMockWrites = true
  assert(await js('!' + $(blackout) + '.disabled'))
  await click(blackout)
  await until(() => controlWrites[0]?.action === 'stop', 'Blackout remains available')
  await until(() => hintIs('Пока действуют ручные настройки'), 'stopped snapshot')

  // A different operator lowered the master and changed red while our toggle
  // was staged. We must not restore our old cap or replay optical opt-ins.
  config.intensity = 85
  config.red = 42
  const polled = polls
  await until(() => polls > polled, 'fresh remote cap snapshot')
  await click('.console-bank--motion .ui-select-trigger')
  await until(() => js("!!document.querySelector('body > .ui-select-menu')"), 'movement menu open at handoff')
  await click(apply)
  await until(() => ownerIs('auto'), 'only confirmed configure activates Auto')
  assert.equal(controlWrites[1].config.studioAuto, true)
  for (const field of ['intensity', 'red', 'width', 'height', 'effect', 'followDeck', 'showLasers', 'showYellowStrobe', 'smokeArmed']) {
    assert(!Object.hasOwn(controlWrites[1].config, field), field + ' must not be replayed')
  }
  assert(await allDelegated())
  assert(await js('(' + minimumContrast + ')()') >= 4.5, 'readable dark ownership and timing notes')
  assert(!(await js("!!document.querySelector('body > .ui-select-menu')")), 'delegated Select popup closes')
  assert.equal(await js($(master) + '.value'), '85')
  assert.match(await js($(master) + ".getAttribute('aria-label')"), /Предел яркости/)
  assert.equal(await js($(red) + '.value'), '42')
  assert(!(await js($('[data-channel=smoke]') + '.disabled')), 'independent smoke settings untouched')
  assert(!(await js($(blackout) + '.disabled')), 'Blackout independent of ownership')
  assert.match(await js($(timing + ' .console-clock') + '.textContent'), /Numark.*Дека 1.*137,5 BPM/s)
  await shot('console-studio-auto-1366')

  status.clock = { source: 'manual', sourceOrigin: 'manual', playing: false, bpm: 120, beat: 0 }
  await until(() => js($(timing + ' .console-clock') + ".textContent.includes('не темп трека')"), 'confirmed reference clock')
  statusOffline = true
  await until(() => ownerIs('offline'), 'stale helper')
  assert(await allDelegated(), 'last confirmed auto lock survives a lost link')
  assert(await js($(autoSwitch) + '.disabled'))
  assert(!/BPM/.test(await js($(timing + ' .console-clock') + '.textContent')))
  statusOffline = false
  await until(() => ownerIs('auto'), 'helper fresh again')

  await toggleAuto()
  await until(() => hintIs('Пока управляет Студия'), 'pending return to manual')
  assert(await allDelegated())
  rejectConfigure = true
  await click(apply)
  await until(() => controlWrites[2]?.config.studioAuto === false, 'mock rejection of manual apply')
  await until(() => js('!' + $(apply) + '.disabled'), 'existing Apply error completes')
  assert(await ownerIs('auto'))
  assert(await allDelegated())
  rejectConfigure = false
  await click(apply)
  await until(() => ownerIs('manual'), 'only committed return unlocks controls')
  assert.equal(controlWrites[3].config.studioAuto, false)
  assert(!(await allDelegated()))
  assert.equal(await js($('[data-channel=width]') + '.value'), '0')
  assert.equal(await js($('[data-channel=height]') + '.value'), '0')
  assert.equal(await js($(master) + '.value'), '85')
  assert.equal(await js($(timing + ' input[type=number]') + '.value'), '155')
  assert.equal(status.clock.bpm, 120, 'clock never written by the browser')

  // Rebase an unedited mode from another operator, but keep local drafts.
  await js($('[data-channel=blue]') + '.focus()')
  await key('rawKeyDown', 'ArrowLeft', 'ArrowLeft', 37)
  await key('keyUp', 'ArrowLeft', 'ArrowLeft', 37)
  config.studioAuto = true
  config.intensity = 210
  status.studioAutoV1 = { enabled: true, masterCap: 180 }
  await until(() => ownerIs('auto'), 'external applied Auto while color draft is dirty')
  assert(await js($(autoSwitch) + '.checked'), 'applied mode rebased without discarding edited fields')
  assert.equal(await js($(master) + '.value'), '180', 'effective cap, neither raw config nor a dirty draft')
  assert.equal(await js($('[data-channel=blue]') + '.value'), '254')
  await click(apply)
  await until(() => controlWrites.length === 5, 'unrelated color Apply modeled')
  assert.equal(controlWrites[4].config.blue, 254)
  assert(!Object.hasOwn(controlWrites[4].config, 'studioAuto'))
  assert(!Object.hasOwn(controlWrites[4].config, 'intensity'))
  allowAutoMockWrites = false

  await js(`localStorage.setItem('ozldmx.appearance', JSON.stringify({theme:'light',lang:'en',reduceMotion:true}))`)
  await send('Page.reload')
  await openConsole('Console')
  await until(() => js("document.documentElement.dataset.theme==='light'"), 'light locale and theme')
  assert(await js('(' + minimumContrast + ')()') >= 4.5)
  assert(await js("getComputedStyle(document.querySelector('.studio-fader'),'::-webkit-slider-thumb').transitionDuration==='0s'"))
  await shot('console-light-en')
  assert.match(await js($('#console-auto-label') + '.textContent'), /Let Studio control the lights/)
  assert(await allDelegated())
  await js(`localStorage.setItem('ozldmx.appearance', JSON.stringify({theme:'ny27',lang:'ru'}))`)
  await viewport(375, 667)
  await send('Page.reload')
  await openConsole()
  grid = await js('(' + layout + ')()')
  assert(!grid.twoColumns && grid.aligned && grid.left >= 0 && grid.right <= grid.width && grid.out === 0 && grid.minFaderHeight >= 44, JSON.stringify(grid))
  await shot('console-mobile-top')
  const switchBounds = () => js(`Array.from(document.querySelectorAll('.console-automation, .console-automation__switch')).map(node => {
    const box = node.getBoundingClientRect()
    return { left: box.left, right: box.right, height: box.height, innerWidth }
  })`)
  for (const w of [375, 320]) {
    await viewport(w, 667)
    for (const box of await switchBounds()) {
      assert(box.left >= 0 && box.right <= box.innerWidth && box.height >= 44, JSON.stringify(box))
    }
  }
  await shot('console-studio-auto-320')
  await viewport(375, 667)
  await js($('.console-bank--smoke') + ".scrollIntoView({block:'end'})")
  await shot('console-mobile-smoke')
  assert.deepEqual(errors, [])
  console.log('PASS: desktop/laptop/375/320px RU/EN; console range/editor/blur regression; safe Studio Auto handoff, disabled banks, real clock and cap, offline/rejected/concurrent Apply against loopback only')
} finally {
  if (ws?.readyState === 1) await send('Browser.close').catch(() => {})
  ws?.close()
  browser.kill()
  server.closeAllConnections()
  server.close()
  await Promise.race([exited, wait(1200)])
  const real = await fs.realpath(profile).catch(() => '')
  if (real && path.dirname(real) === tmp && /^ozl-console-[a-z0-9]+$/i.test(path.basename(real))) {
    await fs.rm(real, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }).catch(() => {})
  }
}
