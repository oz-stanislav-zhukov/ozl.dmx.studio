// Exact Studio entry, synthetic output status and lease, TCP only on loopback.
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'

const [, , distArg, shots] = process.argv
if (!distArg) throw Error('Usage: node tests/manual-axis-ui-smoke.mjs <dist> [screens]')
const dist = await fs.realpath(distArg)
const load = file => fs.readFile(new URL('../profiles/' + file, import.meta.url), 'utf8').then(JSON.parse)
const head = await load('bekboes-dw-8bll-18ch.json')
const spider = await load('mini-spider-show-15ch.json')
const fixture = { universe: 1, address: 16, profile: head.name }
const peer = { universe: 1, address: 1, profile: spider.name }
const epoch = 'synthetic-pan-tilt-test'
const token = 'a'.repeat(32), owner = 'b'.repeat(32)
const ranges = {
  pan: { min: 95, max: 190 }, tilt: { min: 97, max: 177 },
  intensity: { min: 0, max: 160 }, red: { min: 0, max: 255 },
}
let running = true, manual = false, expireNext = false, motionOptIn = false, validRange = true
let pan = 130, tilt = 140
const calls = [], unexpected = [], errors = []
function status() {
  const dmx = Array(512).fill(0)
  dmx[15] = pan
  dmx[16] = tilt
  dmx[21] = 52
  dmx[23] = 35
  const values = { pan, tilt, red: 35, intensity: 52 }
  const reportedRange = validRange ? ranges : { ...ranges, pan: { min: 95, max: 236 } }
  return {
    config: {
      bpm: 128, patch: [peer, { ...fixture, motionEnabled: motionOptIn }],
      outputs: [], customProfiles: { [head.name]: head, [spider.name]: spider },
      manualChannelAudioBindings: [],
    },
    patchRevision: epoch, capabilities: { fixtureManual: 1 }, running, frames: { '1': dmx },
    fixtureManualV1: { isolatedLightBytes: true, manualChannelAudio: 1, fixtures: [
      { id: '1:1', fixture: peer, mode: 'music', ranges: {}, values: {},
        allowed: { capture: true, release: false, write: false, motion: false } },
      { id: '1:16', fixture, mode: manual ? 'manual' : 'music', ranges: reportedRange, values,
        allowed: { capture: !manual, release: manual, write: manual, motion: true },
        ...(manual ? { leaseOwnerId: owner, remainingMs: 19000 } : {}) },
      { id: '1:17', fixture: { ...fixture, address: 17 }, mode: 'music', ranges, values,
        allowed: { capture: true, release: true, write: true, motion: true } },
    ] },
  }
}

const mime = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.woff': 'font/woff', '.woff2': 'font/woff2' }
const server = createServer(async (req, res) => {
  const pathname = new URL(req.url, 'http://127.0.0.1').pathname
  function json(value, code = 200) {
    res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(value))
  }
  if (req.method === 'GET' && pathname === '/api/status') return json(status())
  if (req.method === 'GET' && pathname === '/api/profiles') return json([])
  if (req.method === 'GET' && pathname === '/api/info') return json({ version: 'fixture', sshHost: 'never-contact.invalid' })
  if (req.method === 'POST' && pathname === '/api/action') {
    let text = ''
    for await (const bytes of req) text += bytes
    const raw = JSON.parse(text)
    calls.push(raw)
    if (raw.action === 'stop') { running = false; manual = false; return json(status()) }
    if (raw.action !== 'fixture-manual' || raw.patchRevision !== epoch || JSON.stringify(raw.fixture) !== JSON.stringify(fixture)) {
      unexpected.push(raw.action)
      return json({ error: 'fixture patch changed; refresh the applied patch' }, 400)
    }
    const ack = { applied: true, patchRevision: epoch, fixture, mode: 'manual', leaseOwnerId: owner, leaseMs: 20000 }
    if (running && !manual && raw.op === 'takeover' && !raw.leaseToken) {
      manual = true
      return json({ ...ack, leaseToken: token })
    }
    if (expireNext || !running || !manual || raw.leaseToken !== token) {
      expireNext = false; manual = false
      return json({ error: 'fixture control lease is missing, expired or owned by another operator' }, 400)
    }
    if (raw.op === 'update' && Object.keys(raw.values).every(key => key === 'pan' || key === 'tilt')) {
      for (const [key, value] of Object.entries(raw.values)) {
        const bound = ranges[key]
        if (!motionOptIn || !validRange || !Number.isInteger(value) || value < bound.min || value > bound.max) {
          unexpected.push('unvalidated axis write')
          return json({ error: 'fixture control is unavailable or outside its applied range' }, 400)
        }
        if (key === 'pan') pan = value
        else tilt = value
      }
      return json(ack)
    }
    unexpected.push(raw.op)
    return json({ error: 'unexpected fake operation' }, 400)
  }
  if (pathname.startsWith('/api/') || req.method !== 'GET') {
    unexpected.push(pathname)
    return json({}, 404)
  }
  const rel = pathname === '/' ? 'index.html' : /^\/assets\/[A-Za-z0-9_.-]+$/.test(pathname) ? pathname.slice(1) : null
  if (!rel) return res.writeHead(404).end()
  try {
    const bytes = await fs.readFile(path.join(dist, rel))
    res.writeHead(200, { 'Content-Type': mime[path.extname(rel)] || 'application/octet-stream' }).end(bytes)
  } catch { res.writeHead(404).end() }
})
await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
const origin = 'http://127.0.0.1:' + server.address().port
const temp = await fs.realpath(os.tmpdir())
const browserProfile = await fs.mkdtemp(path.join(temp, 'ozl-axis-cdp-'))
const edge = process.env.EDGE_PATH || path.join(process.env['ProgramFiles(x86)'] || 'C:/Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe')
const child = spawn(edge, ['--headless', '--disable-gpu', '--disable-background-networking', '--disable-component-update',
  '--disable-sync', '--disable-extensions', '--no-first-run', '--no-proxy-server', '--remote-debugging-address=127.0.0.1',
  '--remote-debugging-port=0', '--user-data-dir=' + browserProfile, 'about:blank'],
{ windowsHide: true, stdio: 'ignore' })
const exited = new Promise(resolve => { child.once('exit', resolve); child.once('error', resolve) })
child.on('error', error => errors.push(error.message))

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
let socket, seq = 0
const waiting = new Map()
function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++seq
    const timeout = setTimeout(() => { waiting.delete(id); reject(Error('CDP timeout ' + method)) }, 8000)
    waiting.set(id, msg => { clearTimeout(timeout); msg.error ? reject(Error(msg.error.message)) : resolve(msg.result) })
    socket.send(JSON.stringify({ id, method, params }))
  })
}
async function js(expression) {
  const answer = await send('Runtime.evaluate', { expression, returnByValue: true })
  if (answer.exceptionDetails) throw Error(answer.exceptionDetails.exception?.description || answer.exceptionDetails.text)
  return answer.result.value
}
async function until(check, label, timeout = 8000) {
  for (const stop = Date.now() + timeout; Date.now() < stop;) {
    const found = await check()
    if (found) return found
    await sleep(42)
  }
  throw Error('Timed out: ' + label)
}
const q = selector => 'document.querySelector(' + JSON.stringify(selector) + ')'
const exists = selector => until(() => js('!!' + q(selector)), selector)
const gone = selector => until(() => js('!' + q(selector)), 'gone ' + selector)
async function click(selector) { await exists(selector); await js(q(selector) + '.click()') }
async function key(key, vk, type = 'both') {
  const args = { key, code: key, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk }
  if (type !== 'release') await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...args })
  if (type !== 'press') await send('Input.dispatchKeyEvent', { type: 'keyUp', ...args })
}
const cell = addr => '[data-address="' + addr + '"]'
const rail = cell(16) + ' [type=range]', vertical = cell(17) + ' [type=range]'
const valueUpdates = () => calls.filter(call => call.op === 'update' && Object.keys(call.values).length)
const actualAt = (address, expected) => js(q(cell(address) + ' output') + '?.textContent.trim() === ' + JSON.stringify(String(expected)))
const owned = '.fixture-control-mode__state[data-owner="manual-self"]'

async function capture(name) {
  if (!shots) return
  await fs.mkdir(shots, { recursive: true })
  const img = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  await fs.writeFile(path.join(shots, name + '.png'), Buffer.from(img.data, 'base64'))
}

try {
  const port = await until(async () => {
    try { return (await fs.readFile(path.join(browserProfile, 'DevToolsActivePort'), 'utf8')).split(/\r?\n/)[0] }
    catch { return null }
  }, 'Edge profile')
  const pages = await fetch('http://127.0.0.1:' + port + '/json/list').then(res => res.json())
  socket = new WebSocket(pages.find(p => p.type === 'page').webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject })
  socket.onmessage = message => {
    const msg = JSON.parse(message.data)
    if (waiting.has(msg.id)) { waiting.get(msg.id)(msg); waiting.delete(msg.id) }
    if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.text)
    if (msg.method === 'Network.requestWillBeSent') {
      const url = msg.params.request.url
      if (!url.startsWith(origin + '/') && !/^(about:blank$|data:)/.test(url)) unexpected.push(url)
    }
  }
  for (const mode of ['Page', 'Runtime', 'Network']) await send(mode + '.enable')
  await send('Network.setBlockedURLs', { urls: ['https://*'] })
  await send('Emulation.setDeviceMetricsOverride', { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false })
  await send('Page.navigate', { url: origin + '/' })
  await click('.rail__btn[aria-label="Ручной DMX"]')
  await click('.manual-fixtures__item:has([title="BEKBOES DW-8BLL 18CH"])')
  await exists(cell(16))
  assert.equal(await js('!!' + q(rail)), false, 'motionEnabled missing means no editable axis')
  assert.equal(await js('document.querySelectorAll(".manual-fixtures__item").length'), 2, 'status-only ghost address cannot be selected')
  assert.equal(calls.length, 0)

  motionOptIn = true // Fake applied status change, no UI action or physical output.
  await exists(rail)
  assert.equal(await js(q(rail) + '.disabled'), true, 'Auto reads but cannot write')
  assert.deepEqual(await js('[' + q(rail) + '.min, ' + q(rail) + '.max, ' + q(vertical) + '.min, ' + q(vertical) + '.max]'), ['95', '190', '97', '177'])
  pan = 132
  await until(() => actualAt(16, 132), 'changing simulated automatic frame')
  assert.equal(await js(q(rail) + '.value'), '132')
  assert.equal(calls.length, 0)
  for (const address of [18, 19, 20, 21, 23, 28, 29, 30, 31, 32, 33]) {
    assert.equal(await js('!!' + q(cell(address) + ' input')), false, 'locked address ' + address)
  }
  assert.equal(await js('!!' + q('[data-testid="manual-source-16"]')), false, 'no audio source for motors')
  await exists('[data-testid="manual-source-24"]')
  await click('[data-op="takeover"]')
  await exists(owned)
  assert.equal(await js(q(rail) + '.disabled'), false)
  assert.equal(valueUpdates().length, 0, 'takeover holds axes without a setpoint write')

  await js(q(rail) + '.value = 150; ' + q(rail) + '.dispatchEvent(new Event("input", {bubbles:true}))')
  assert.equal(valueUpdates().length, 0, 'programmatic edit cannot send an axis command')
  await js(q(rail) + '.value = 132; ' + q(rail) + '.focus()')
  await key('ArrowRight', 39, 'press')
  const setpoint = Number(await js(q(rail) + '.value'))
  assert.equal(setpoint, 133, 'trusted ArrowRight uses helper byte range')
  pan = 137
  await until(() => actualAt(16, 137), 'readback changes while operator touches fader')
  assert.equal(await js(q(rail) + '.value'), '133', 'readback cannot move a grabbed fader')
  assert.equal(valueUpdates().length, 0)
  await key('ArrowRight', 39, 'release')
  await until(() => valueUpdates().length === 1, 'explicit release updates exactly one axis')
  assert.deepEqual(valueUpdates()[0], { action: 'fixture-manual', op: 'update', patchRevision: epoch, fixture, leaseToken: token, values: { pan: 133 } })
  await until(() => actualAt(16, 133), 'acknowledged readback')
  await until(() => js(q(rail) + '.disabled === false'), 'axis released after current snapshot')

  await click('.manual-fixtures__item:has([title="LED Mini Spider 15CH Show"])')
  await click('.manual-fixtures__item:has([title="BEKBOES DW-8BLL 18CH"])')
  assert.equal(valueUpdates().length, 1, 'selecting fixtures never sets an axis')
  validRange = false
  await gone(rail)
  assert.match(await js(q(cell(16)) + '.innerText'), /Диапазон позиции не подтверждён/)
  validRange = true
  await exists(rail)
  await capture('manual-pan-tilt-1366')

  expireNext = true // The fake backend refuses a lease that expired between status and write.
  await js(q(vertical) + '.focus()')
  await key('ArrowLeft', 37)
  await until(() => !manual, 'expired lease rejected by fixture helper')
  await until(() => js(q(vertical) + '.disabled === true'), 'failed edit locked after authoritative refresh')
  assert.equal(tilt, 140, 'expired lease did not move the fake axis')
  assert.deepEqual(valueUpdates()[1].values, { tilt: 139 })

  await click('[data-op="takeover"]')
  await exists(owned)
  await js(q(rail) + '.focus()')
  await key('ArrowRight', 39, 'press')
  await click('.show-toolbar__blackout')
  await until(() => !running && !manual, 'fake stop')
  await until(() => js(q(rail) + '.disabled === true'), 'Blackout revokes UI writes')
  await key('ArrowRight', 39, 'release')
  assert.equal(valueUpdates().length, 2, 'no pending motor gesture or lease persists over Blackout')

  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 720, deviceScaleFactor: 1, mobile: false })
  const inBounds = await js(q(rail) + '.getBoundingClientRect().right <= innerWidth + 1')
  assert.equal(inBounds, true)
  const narrow = await js('[' + q(cell(16) + ' [type=number]') + '.value, getComputedStyle(' +
    q(cell(16) + ' [type=number]') + ').appearance]')
  assert.deepEqual(narrow, ['133', 'textfield'], 'all three coordinate digits fit without spin buttons')
  await capture('manual-pan-tilt-375-stopped')
  assert.deepEqual(errors, [])
  assert.deepEqual(unexpected, [])
  console.log('PASS exact Studio entry: A016/A017 opt-in ranges, Auto readback/no writes, trusted release once, ghost and optical locks, expired lease, Blackout and 375px, zero external or device calls')
} catch (error) {
  await capture('manual-pan-tilt-failure').catch(() => {})
  throw error
} finally {
  if (socket?.readyState === WebSocket.OPEN) { await send('Browser.close').catch(() => {}); socket.close() }
  await Promise.race([exited, sleep(1300)])
  if (child.exitCode === null && !child.killed) child.kill()
  server.closeAllConnections(); server.close()
  const checked = await fs.realpath(browserProfile).catch(() => '')
  if (checked && path.dirname(checked) === temp && /^ozl-axis-cdp-[a-z0-9]+$/i.test(path.basename(checked))) {
    await fs.rm(checked, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }).catch(() => {})
  }
}
