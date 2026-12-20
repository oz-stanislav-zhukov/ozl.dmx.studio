// Windows Edge, local static fixture only. Usage: node tests/manual-fixtures-ui-smoke.mjs [screenshot-folder]
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from '../web/node_modules/vite/dist/node/index.js'

const screens = process.argv[2] ? path.resolve(process.argv[2]) : null
if (screens) await fs.mkdir(screens, { recursive: true })
const tmp = await fs.realpath(os.tmpdir())
const scratch = await fs.mkdtemp(path.join(tmp, 'ozl-manual-ui-'))
const dist = path.join(scratch, 'dist')
const profile = path.join(scratch, 'profile')
const root = fileURLToPath(new URL('../web/', import.meta.url))
const entry = 'qa/manual-fixtures/index.html'
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff': 'font/woff', '.woff2': 'font/woff2' }
let server, processHandle, socket, exit
const apiRequests = [], runtimeErrors = []
let seq = 0
const pending = new Map()

async function until(fn, label) {
  for (let i = 0; i < 120; i++) { const value = await fn(); if (value) return value; await sleep(50) }
  throw Error('Timed out: ' + label)
}

function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++seq
    const timer = setTimeout(() => { pending.delete(id); reject(Error('CDP timeout: ' + method)) }, 6000)
    pending.set(id, msg => {
      clearTimeout(timer)
      msg.error ? reject(Error(msg.error.message)) : resolve(msg.result)
    })
    socket.send(JSON.stringify({ id, method, params }))
  })
}

async function js(expression) {
  const response = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (response.exceptionDetails) throw Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text)
  return response.result.value
}
const $ = sel => 'document.querySelector(' + JSON.stringify(sel) + ')'
const click = sel => js($(sel) + '.click()')
const exists = sel => until(() => js('!!' + $(sel)), sel)
const action = op => '.manual-fixtures__editor [data-op="' + op + '"]'
const activeOwner = () => js($('.manual-fixtures__editor [data-owner]') + '?.dataset.owner ?? null')
const intensity = '[data-parameter="intensity"] input[type=range]'
const count = () => js('window.qaManual.requests.length')
const viewport = (width, height) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })

const untrustedInput = (selector, value) => js(
  $(selector) + '.value=' + JSON.stringify(String(value)) + ';' +
  $(selector) + ".dispatchEvent(new Event('input',{bubbles:true}))"
)
async function stepFader() {
  await js($(intensity) + '.focus()')
  const event = { key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39, nativeVirtualKeyCode: 39 }
  await send('Input.dispatchKeyEvent', { ...event, type: 'rawKeyDown' })
  await send('Input.dispatchKeyEvent', { ...event, type: 'keyUp' })
}

async function keyboardSelect(selector) {
  await js($(selector) + '.focus()')
  const enter = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 }
  await send('Input.dispatchKeyEvent', { ...enter, type: 'keyDown', text: '\r' })
  await send('Input.dispatchKeyEvent', { ...enter, type: 'keyUp' })
}

async function shot(name) {
  if (!screens) return
  await js("document.fonts.ready.then(() => true)")
  await sleep(180)
  const png = await send('Page.captureScreenshot', { format: 'png' })
  await fs.writeFile(path.join(screens, name + '.png'), Buffer.from(png.data, 'base64'))
}

try {
  await build({
    root, configFile: path.join(root, 'vite.config.ts'),
    build: { outDir: dist, rollupOptions: { input: path.join(root, entry) } },
  })
  server = createServer(async (req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname
    if (req.method !== 'GET' || pathname.startsWith('/api/')) {
      apiRequests.push([req.method, pathname]); res.writeHead(405).end(); return
    }
    const relative = pathname === '/' ? entry : /^\/assets\/[a-zA-Z0-9._-]+$/.test(pathname) ? pathname.slice(1) : null
    if (!relative) { res.writeHead(404).end(); return }
    try {
      const bytes = await fs.readFile(path.join(dist, relative))
      res.writeHead(200, { 'Content-Type': mime[path.extname(relative)] || 'application/octet-stream', 'Cache-Control': 'no-store' })
      res.end(bytes)
    } catch { res.writeHead(404).end() }
  })
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  const url = 'http://127.0.0.1:' + server.address().port
  const edge = path.join(process.env['ProgramFiles(x86)'] || 'C:/Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe')
  processHandle = spawn(edge, [
    '--headless', '--disable-gpu', '--disable-sync', '--disable-background-networking', '--disable-extensions',
    '--disable-component-update', '--no-first-run', '--no-default-browser-check', '--remote-debugging-address=127.0.0.1',
    '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank',
  ], { windowsHide: true, stdio: 'ignore' })
  exit = new Promise(resolve => processHandle.once('exit', resolve))
  processHandle.on('error', error => runtimeErrors.push(error.message))
  const port = await until(async () => {
    try { return (await fs.readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).split(/\r?\n/)[0] } catch { return null }
  }, 'Edge debug port')
  const pages = await fetch('http://127.0.0.1:' + port + '/json/list').then(response => response.json())
  socket = new WebSocket(pages.find(page => page.type === 'page').webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject })
  socket.onmessage = event => {
    const msg = JSON.parse(event.data)
    if (pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id) }
    if (msg.method === 'Runtime.exceptionThrown') runtimeErrors.push(msg.params.exceptionDetails.text)
  }
  await send('Page.enable'); await send('Network.enable'); await send('Runtime.enable')
  await send('Network.setBlockedURLs', { urls: ['https://*'] })
  await viewport(1366, 768)
  await send('Page.navigate', { url })
  await exists('.manual-fixtures__notice')
  assert.equal(await js('document.querySelectorAll(".fixture-control-mode button, .manual-fixtures input").length'), 0)
  await js('window.qaManual.start()')
  await exists('.manual-fixtures__editor')
  assert(await js($('.manual-fixtures__heading') + ".innerText.includes('U1/A016')"))
  assert(await js($('.manual-fixtures__heading h2') + ".innerText.includes('BEKBOES')"))
  assert.equal(await activeOwner(), 'music')
  assert.equal(await count(), 0)

  await keyboardSelect(action('takeover'))
  await until(async () => await count() === 1, 'keyboard takeover')
  assert.equal(await activeOwner(), 'music', 'ownership must remain unchanged while pending')
  await click('[data-qa-mirror] [data-op="takeover"]')
  assert.equal(await count(), 1, 'per-fixture mirror must not send a duplicate')
  await js("window.qaManual.settle('conflict')")
  await exists('.manual-fixtures [role=alert]')
  assert.equal(await activeOwner(), 'music')
  await click(action('takeover')); await js('window.qaManual.settle()')
  await until(async () => await activeOwner() === 'manual-self', 'confirmed manual')
  assert.equal(await js($('[data-qa-mirror] [data-owner]') + '.dataset.owner'), 'manual-self')
  assert.equal(await js('document.querySelectorAll(".manual-fixtures input[type=range]").length'), 5)
  assert(await js($('.manual-fixtures__editor') + ".innerText.includes('Движение здесь заблокировано')"))

  await untrustedInput(intensity, 190)
  assert.equal(await count(), 2, 'programmatic fader updates cannot send')
  await js($(intensity) + ".value='72'")
  await stepFader()
  await until(async () => await count() === 3, 'trusted keyboard step')
  assert.deepEqual(await js('window.qaManual.requests.at(-1)'), {
    op: 'update', target: { patchRevision: 'qa-patch', universe: 1, address: 16, profile: 'BEKBOES DW-8BLL 18CH' },
    values: { intensity: 73 },
  })
  await js('window.qaManual.settle()')
  await until(() => js('!' + $(intensity) + '.disabled'), 'lease and field confirmed')
  assert.equal(await js($('[data-parameter="intensity"] output') + '.innerText'), '73')
  await shot('manual-fixture-desktop')

  await js('window.qaManual.motionAllowed(true)')
  assert.equal(await js("!!document.querySelector('[data-address=\"16\"] input')"), false)
  await js('window.qaManual.motionAllowed(false)')
  assert.equal(await count(), 3)

  await viewport(375, 667)
  assert(await js(String.raw`(() => {
    const panel = document.querySelector('.manual-fixtures'), editor = panel.querySelector('.manual-fixtures__editor')
    const list = panel.querySelector('.manual-fixtures__list')
    return editor.getBoundingClientRect().top >= list.getBoundingClientRect().bottom &&
      panel.scrollWidth <= panel.clientWidth + 1 &&
      [...editor.querySelectorAll('button,input')].every(control => control.getBoundingClientRect().right <= innerWidth)
  })()`), 'narrow layout clips an editor control')
  await shot('manual-fixture-narrow')

  await js("document.querySelectorAll('.manual-fixtures__item')[1].click()")
  assert.equal(await activeOwner(), 'manual-other')
  assert(await js($(action('takeover')) + '.disabled && ' + $(action('release')) + '.disabled'))
  assert.equal(await js('document.querySelectorAll(".manual-fixtures input[type=range]").length'), 0)
  await js("document.querySelectorAll('.manual-fixtures__item')[0].click()")
  await js('window.qaManual.patch({connected:false,running:false})')
  await until(async () => await activeOwner() === null, 'offline ownership unknown')
  assert(await js($(action('release')) + '.disabled'))
  assert.equal(await count(), 3)
  await js('window.qaManual.patch({connected:true,running:true})')
  await click('[data-qa-mirror] [data-op="release"]')
  assert.equal(await js('window.qaManual.requests.at(-1).op'), 'release')
  await js('window.qaManual.settle()')
  await until(async () => await activeOwner() === 'music', 'authoritative release')
  assert.equal(await js('document.querySelectorAll(".manual-fixtures input[type=range]:not(:disabled)").length'), 0)
  assert.equal(await count(), 4)

  await send('Page.navigate', { url: url + '?lang=en' })
  await exists('.manual-fixtures__notice')
  assert(await js($('.manual-fixtures__notice') + ".innerText.includes('Controller offline')"))
  assert(await js($('.manual-fixtures h1') + ".innerText.includes('Manual DMX')"))
  assert.deepEqual(apiRequests, [])
  assert.deepEqual(runtimeErrors, [])
  console.log('PASS: mock capability only, validated target/ranges, keyboard capture, shared pending/error, explicit apply/release, remote/offline/no-motion interlocks, 1366×768 and 375×667, RU/EN, 0 API requests')
} finally {
  if (socket?.readyState === WebSocket.OPEN) { await send('Browser.close').catch(() => {}); socket.close() }
  await Promise.race([exit ?? Promise.resolve(), sleep(1200)])
  if (processHandle?.exitCode === null) processHandle.kill()
  server?.closeAllConnections(); server?.close()
  const actual = await fs.realpath(scratch).catch(() => '')
  if (actual && path.dirname(actual) === tmp && /^ozl-manual-ui-[a-z0-9]+$/i.test(path.basename(actual))) {
    await fs.rm(actual, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }).catch(() => {})
  }
}
