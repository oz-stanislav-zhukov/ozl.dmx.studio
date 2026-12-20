// Exact Studio entry point with synthetic preload. No production URL, firmware or data changes.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { ordersFixture } from './ny27-orders-fixture.mjs'

const [, , distArg, screens] = process.argv
if (!distArg) throw Error('Usage: node tests/ny27-orders-ui-smoke.mjs <isolated Studio dist> [screens dir]')
const dist = await fs.realpath(distArg)
const tmp = await fs.realpath(os.tmpdir())
const profile = await fs.mkdtemp(path.join(tmp, 'ozl-ny27-orders-cdp-'))
const errors = [], unexpectedHttp = [], foreignHttp = []
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'application/javascript', '.woff2': 'font/woff2', '.woff': 'font/woff' }
const server = createServer(async (req, res) => {
  const route = new URL(req.url, 'http://127.0.0.1').pathname
  function json(value, status = 200) {
    res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(value))
  }
  if (req.method !== 'GET') { unexpectedHttp.push([req.method, route]); return json({}, 405) }
  if (route === '/api/status') return json({ error: 'fixture: offline' }, 503)
  if (route === '/api/profiles') return json([])
  if (route === '/api/info') return json({ version: 'fixture' })
  if (route.startsWith('/api/')) { unexpectedHttp.push([req.method, route]); return json({}, 404) }
  const file = route === '/' ? 'index.html' : /^\/assets\/[a-zA-Z0-9_.-]+$/.test(route) ? route.slice(1) : null
  if (!file) return res.writeHead(404).end()
  try {
    const bytes = await fs.readFile(path.join(dist, file))
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] ?? 'application/octet-stream' }).end(bytes)
  } catch { res.writeHead(404).end() }
})
await new Promise((resolve, reject) => { server.on('error', reject); server.listen(0, '127.0.0.1', resolve) })
const origin = 'http://127.0.0.1:' + server.address().port
const edge = process.env.EDGE_PATH || path.join(process.env['ProgramFiles(x86)'] || 'C:/Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe')
const child = spawn(edge, [
  '--headless', '--disable-gpu', '--disable-extensions', '--disable-background-networking',
  '--disable-component-update', '--disable-sync', '--no-first-run', '--no-proxy-server',
  '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank',
], { windowsHide: true, stdio: 'ignore' })
const exit = new Promise(resolve => { child.once('exit', resolve); child.once('error', resolve) })
child.on('error', error => errors.push(error.message))

let socket, counter = 0
const waiters = new Map()
const sleep = delay => new Promise(resolve => setTimeout(resolve, delay))
function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++counter
    const timeout = setTimeout(() => { waiters.delete(id); reject(Error('CDP timeout: ' + method)) }, 8000)
    waiters.set(id, result => {
      clearTimeout(timeout)
      result.error ? reject(Error(result.error.message)) : resolve(result.result)
    })
    socket.send(JSON.stringify({ id, method, params }))
  })
}
async function js(expression) {
  const result = await send('Runtime.evaluate', { expression, returnByValue: true })
  if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text)
  return result.result.value
}
async function until(check, label, timeout = 9000) {
  for (const stop = Date.now() + timeout; Date.now() < stop;) {
    const value = await check()
    if (value) return value
    await sleep(24)
  }
  throw Error('Timed out: ' + label)
}
const one = selector => 'document.querySelector(' + JSON.stringify(selector) + ')'
const exist = selector => until(() => js('!!' + one(selector)), selector)
const gone = selector => until(() => js('!' + one(selector)), 'gone: ' + selector)
const text = selector => js(one(selector) + '?.innerText')
const tab = name => '[data-ny27-orders] [data-tab-id="' + name + '"]'
const id = n => '12345678-1234-4123-8123-00000000000' + n
const order = n => '[data-order-id="' + id(n) + '"]'
async function click(selector) {
  await exist(selector)
  await js(one(selector) + '.focus(); ' + one(selector) + '.click()')
}
async function key(key, code, number) {
  const data = { key, code, windowsVirtualKeyCode: number, nativeVirtualKeyCode: number }
  await send('Input.dispatchKeyEvent', { type: 'keyDown', ...data, ...(key === 'Enter' ? { text: '\r', unmodifiedText: '\r' } : {}) })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', ...data })
}
async function measure(width, height, touch = false) {
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
  await send('Emulation.setTouchEmulationEnabled', { enabled: touch, maxTouchPoints: touch ? 1 : undefined })
}
async function capture(name) {
  if (!screens) return
  await fs.mkdir(screens, { recursive: true })
  const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  await fs.writeFile(path.join(screens, name + '.png'), Buffer.from(shot.data, 'base64'))
}
async function bounded() {
  const size = await js("(" + function () {
    const section = document.querySelector('[data-ny27-orders]')
    const boundary = section.getBoundingClientRect()
    const children = Array.from(section.querySelectorAll('[data-order-id], [data-order-id] button, [role="tab"]'))
    return {
      boundary: boundary.right <= innerWidth && boundary.left >= 0,
      allFit: children.every(el => el.getBoundingClientRect().right <= boundary.right + 1),
      noScroll: section.scrollWidth <= section.clientWidth + 1,
      touchHits: children.filter(e => e.tagName === 'BUTTON').every(e => e.getBoundingClientRect().height >= 44),
    }
  }.toString() + ")()")
  assert.equal(size.boundary, true)
  assert.equal(size.allFit, true)
  assert.equal(size.noScroll, true)
  return size
}
async function contrast() {
  return js("(" + function () {
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
    ctx.canvas.width = ctx.canvas.height = 1
    function rgb(value) {
      ctx.clearRect(0, 0, 1, 1)
      ctx.fillStyle = typeof value === 'string' ? value : '#000'
      ctx.fillRect(0, 0, 1, 1)
      return Array.from(ctx.getImageData(0, 0, 1, 1).data)
    }
    function background(el) {
      if (!el) return [255, 255, 255]
      const [r, g, b, a] = rgb(getComputedStyle(el).backgroundColor)
      if (a === 255) return [r, g, b]
      const under = background(el.parentElement)
      return [r, g, b].map((value, index) => value * a / 255 + under[index] * (1 - a / 255))
    }
    function luminance(color) {
      return color.slice(0, 3).map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
        .reduce((sum, v, index) => sum + v * [.2126, .7152, .0722][index], 0)
    }
    const selectors = '.ny27-orders :is(h2,button,time,strong,.ny27-orders__sync,.ny27-orders__meta,.ny27-orders__artist,.ny27-orders__duplicate)'
    const samples = Array.from(document.querySelectorAll(selectors)).filter(el => !el.disabled && el.innerText?.trim()).map(el => {
      const fore = luminance(rgb(getComputedStyle(el).color))
      const back = luminance(background(el))
      return { label: el.innerText.trim(), value: (Math.max(fore, back) + .05) / (Math.min(fore, back) + .05) }
    })
    return { count: samples.length, minimum: Math.min(...samples.map(s => s.value)), failures: samples.filter(s => s.value < 4.5) }
  }.toString() + ")()")
}
const ru = '.rail__btn[aria-label="Заказы NY27"]'
const en = '.rail__btn[aria-label="NY27 requests"]'
const ids = () => js('Array.from(document.querySelectorAll("[data-order-id]"), row => row.dataset.orderId)')
const readCount = () => js('__ordersFixture.calls.reads')
const writes = () => js('__ordersFixture.calls.writes')

try {
  const port = await until(async () => {
    try { return (await fs.readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).split(/\r?\n/)[0] }
    catch { return null }
  }, 'Edge CDP')
  const pages = await fetch('http://127.0.0.1:' + port + '/json/list').then(res => res.json())
  socket = new WebSocket(pages.find(page => page.type === 'page').webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject })
  socket.onmessage = event => {
    const message = JSON.parse(event.data)
    if (waiters.has(message.id)) { waiters.get(message.id)(message); waiters.delete(message.id) }
    if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.text)
    if (message.method === 'Network.requestWillBeSent') {
      const url = message.params.request.url
      if (!url.startsWith(origin + '/') && !/^(data:|about:blank$)/.test(url)) foreignHttp.push(url)
    }
  }
  for (const domain of ['Page', 'Runtime', 'Network']) await send(domain + '.enable')
  await send('Network.setBlockedURLs', { urls: ['https://*'] })
  await send('Page.addScriptToEvaluateOnNewDocument', { source: '(' + ordersFixture.toString() + ')()' })
  await measure(1366, 768)
  await send('Page.navigate', { url: origin + '/' })
  await click(ru)
  await exist('[data-orders-loading]')
  await exist('[data-orders-unavailable]')
  assert((await text('[data-orders-unavailable]')).includes('Сохрани ключ'))
  assert.deepEqual(await ids(), [])
  assert.equal(await js(one('[data-orders-backup]') + '.target'), '_blank')
  await click('[data-orders-settings]')
  await exist('#ny27-admin-key')
  assert.equal(await js(one('#studio-setting-ny27') + '.getAttribute("aria-selected")'), 'true')
  assert.equal(await readCount(), 1, 'settings does not refetch during key edit')
  await js('__ordersFixture.state.code = null')
  await key('Escape', 'Escape', 27)
  await exist('[data-orders-synced]')
  assert.deepEqual(await ids(), [id(1), id(2), id(3)])
  assert.equal(await js(one(order(1)) + '.querySelector("img") === null'), true, 'guest content is literal text')
  assert.equal(await js('!!' + one(order(3) + ' .ny27-orders__duplicate')), true)
  assert.equal(await js('!!' + one('[data-orders-backup]')), false, 'no primary external admin link')
  assert.equal(await js('!!' + one('[data-ny27-requests]') + ' && !!' + one('.ny27-now-playing')), true)
  await bounded()
  const dark = await contrast()
  assert.deepEqual(dark.failures, [])
  await capture('orders-1366-dark')

  await js('__ordersFixture.state.mutation = "held"; ' + one(order(1) + ' [data-order-played]') + '.focus()')
  await key('Enter', 'Enter', 13)
  await until(() => js('!!__ordersFixture.state.hold'), 'confirmed user gesture pending')
  assert.deepEqual(await writes(), [{ id: id(1), revision: 2, status: 'played' }])
  assert.deepEqual(await ids(), [id(1), id(2), id(3)], 'no optimistic move')
  assert.equal(await js(one('[data-orders-refresh]') + '.disabled'), true)
  await js('__ordersFixture.allowMutation()')
  await gone(order(1))
  await until(() => js('document.activeElement.dataset.orderId === ' + JSON.stringify(id(2))), 'actual next-row focus')
  await click(tab('played'))
  assert.deepEqual(await ids(), [id(4), id(1)])
  await click(tab('queued'))
  await click(order(2) + ' [data-order-remove]')
  await gone(order(2))
  assert.deepEqual((await writes()).at(-1), { id: id(2), revision: 1, status: 'canceled' })
  await click('[data-orders-undo]')
  await exist(order(2))
  assert.deepEqual((await writes()).at(-1), { id: id(2), revision: 2, status: 'queued' })
  await click(order(2) + ' [data-order-remove]')
  await gone(order(2))
  await click(tab('canceled'))
  assert.deepEqual(await ids(), [id(5), id(2)])
  await click(order(2) + ' [data-order-restore]')
  await gone(order(2))
  await click(tab('queued'))
  await exist(order(2))

  await click(order(2) + ' [data-order-find]')
  assert.equal(await js(one('[data-query-title]') + '.value'), 'Light Between Stars (Extended Mix)')
  assert.equal(await js(one('[data-query-artist]') + '.value'), 'Mira Rose')
  assert.equal(await js('document.activeElement === ' + one('[data-query-title]')), true)
  assert.deepEqual((await writes()).map(x => x.status), ['played', 'canceled', 'queued', 'canceled', 'queued'])

  await js('__ordersFixture.state.mutation = "conflict"')
  const beforeConflict = await readCount()
  await click(order(2) + ' [data-order-played]')
  await until(() => js('__ordersFixture.calls.reads > ' + beforeConflict), 'conflict authoritative refresh')
  await until(() => js(one(order(2) + ' [data-order-played]') + '?.disabled === false'), 'unblocked after refresh')
  assert((await text('[data-orders-action]')).includes('уже обновили'))
  assert.equal((await writes()).length, 6)
  assert.equal((await writes()).at(-1).revision, 5)
  await js('__ordersFixture.state.mutation = "ambiguous"')
  await click(order(2) + ' [data-order-played]')
  await gone(order(2))
  assert((await text('[data-orders-action]')).includes('Ответ не получен'))
  assert.equal((await writes()).length, 7, 'no repeat on unknown outcome')
  assert.equal((await writes()).at(-1).revision, 6)
  await click(tab('played'))
  assert.deepEqual(await ids(), [id(4), id(2), id(1)])

  await js('__ordersFixture.state.code = "unavailable"')
  await click('[data-orders-refresh]')
  await exist('[data-orders-stale]')
  assert.deepEqual(await ids(), [id(4), id(2), id(1)])
  assert.equal(await js(one(order(4) + ' [data-order-restore]') + '.disabled'), true)
  await js('__ordersFixture.state.code = null')
  await click('[data-orders-refresh]')
  await gone('[data-orders-stale]')

  const beforeIdle = await readCount()
  await until(() => js('__ordersFixture.calls.reads > ' + beforeIdle), 'real 15-second visible refresh', 17000)
  await until(() => js('__ordersFixture.calls.inFlight === 0'), 'refresh settled')
  await js('__ordersFixture.visible(false)')
  const beforeHidden = await readCount()
  await sleep(15_350)
  assert.equal(await readCount(), beforeHidden, 'no refresh while hidden')
  await js('__ordersFixture.visible(true)')
  await until(() => js('__ordersFixture.calls.reads > ' + beforeHidden), 'single wake refresh')
  await until(() => js('__ordersFixture.calls.inFlight === 0'), 'wake settled')
  assert.equal(await js('__ordersFixture.calls.peakReads'), 1)
  await js('__ordersFixture.state.code = "signed-out"')
  await click('[data-orders-refresh]')
  await exist('[data-orders-unavailable]')
  assert.deepEqual(await ids(), [])
  assert.equal((await text('[data-ny27-orders]')).includes('Listener'), false, 'private rows cleared on sign-out')
  assert.equal(await js("JSON.stringify(localStorage).includes('Listener') || JSON.stringify(sessionStorage).includes('Listener')"), false)
  assert.equal(await js('__ordersFixture.calls.liveWrites'), 0)

  await measure(375, 700, true)
  await send('Page.navigate', { url: origin + '/?theme=light&lang=en' })
  await exist(en)
  await js('__ordersFixture.state.code = null')
  await click(en)
  await exist('[data-orders-synced]')
  assert.equal(await js('document.documentElement.dataset.uiMotion'), 'reduced')
  assert.equal((await bounded()).touchHits, true)
  const light = await contrast()
  assert.deepEqual(light.failures, [])
  await capture('orders-375-light')
  await measure(320, 640, true)
  assert.equal((await bounded()).touchHits, true)
  assert.equal(await js('new Set(Array.from(document.querySelectorAll(".ny27-orders__row:first-child .ny27-orders__row-actions button"), e => e.getBoundingClientRect().top)).size'), 1, 'actions keep one row on 320px')
  await capture('orders-320-light')
  await measure(1920, 1080)
  await bounded()
  await capture('orders-1920-light')
  await send('Page.navigate', { url: origin + '/?browser=1&lang=en' })
  await exist(en)
  await until(() => js('typeof window.ozlNy27Orders === "undefined"'), 'browser document without preload')
  await click(en)
  await exist('[data-orders-unavailable]')
  assert.equal(await readCount(), 0)
  assert.deepEqual(await writes(), [])
  assert.deepEqual(await ids(), [])
  assert.deepEqual(unexpectedHttp, [])
  assert.deepEqual(foreignHttp, [])
  assert.deepEqual(errors, [])
  console.log('PASS actual Studio: FIFO, pending CAS focus-next, history, remove/undo/restore, local prefill, authority, loss/reconnect, 15s lifecycle, RU/EN, four viewports and no external or DMX calls')
  console.log('Contrast: dark ' + dark.minimum.toFixed(2) + ':1 (' + dark.count + ' samples), light ' +
    light.minimum.toFixed(2) + ':1 (' + light.count + ' samples), zero failures')
} catch (error) {
  await capture('orders-failure').catch(() => {})
  throw error
} finally {
  if (socket?.readyState === WebSocket.OPEN) { await send('Browser.close').catch(() => {}); socket.close() }
  await Promise.race([exit, sleep(1400)])
  if (child.exitCode === null && !child.killed) child.kill()
  server.closeAllConnections()
  server.close()
  const checked = await fs.realpath(profile).catch(() => '')
  if (checked && path.dirname(checked) === tmp && /^ozl-ny27-orders-cdp-[a-z0-9]+$/i.test(path.basename(checked))) {
    await fs.rm(checked, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }).catch(() => {})
  }
}
