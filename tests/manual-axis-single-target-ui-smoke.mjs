// Exact Studio entry, synthetic output status and lease, TCP only on loopback.
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'

const [, , distArg, shots] = process.argv
if (!distArg) throw Error('Usage: node tests/manual-axis-single-target-ui-smoke.mjs <dist> [screens]')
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
  panelPan: { min: 113, max: 143 }, panelTilt: { min: 119, max: 137 },
}
let running = true, manual = false, expireNext = false, motionOptIn = true, validRange = true
let pan = 130, tilt = 140, panelPan = 128, panelTilt = 128
let cap = false, panelCap = false, grant = true, nextTrial = 0
const calls = [], unexpected = [], errors = []
function status() {
  const dmx = Array(512).fill(0)
  dmx[15] = pan
  dmx[16] = tilt
  dmx[19] = panelPan
  dmx[20] = panelTilt
  dmx[21] = 52
  dmx[23] = 35
  const values = { pan, tilt, panelPan, panelTilt, red: 35, intensity: 52 }
  const reportedRange = validRange ? ranges : { ...ranges, pan: { min: 95, max: 236 } }
  return {
    config: {
      bpm: 128, patch: [peer, { ...fixture, motionEnabled: motionOptIn }],
      outputs: [], customProfiles: { [head.name]: head, [spider.name]: spider },
      manualChannelAudioBindings: [],
    },
    patchRevision: epoch, capabilities: { fixtureManual: 1 }, running, frames: { '1': dmx },
    fixtureManualV1: { isolatedLightBytes: true, manualChannelAudio: 1, ...(cap ? { manualAxisSingleTarget: 1 } : {}),
      ...(panelCap ? { manualPanelMotion: 1 } : {}), fixtures: [
      { id: '1:1', fixture: peer, mode: 'music', ranges: {}, values: {},
        allowed: { capture: true, release: false, write: false, motion: false } },
      { id: '1:16', fixture, mode: manual ? 'manual' : 'music', ranges: reportedRange, values,
        allowed: { capture: !manual, release: manual, write: manual, motion: true },
        ...(manual ? { leaseOwnerId: owner, remainingMs: 19000 } : {}),
        ...(manual && cap && grant && running && Date.now() >= nextTrial ? { axisStepRanges: {
          pan: { min: pan - 4, max: pan + 4 }, tilt: { min: tilt - 4, max: tilt + 4 },
        } } : {}) },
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
    if (raw.op === 'update' && Object.keys(raw.values).every(key => key === 'pan' || key === 'tilt' ||
      panelCap && ['panelPan', 'panelTilt'].includes(key))) {
      if (raw.axisStep) {
        const [field, target] = Object.entries(raw.values)[0] || []
        const value = field === 'pan' ? pan : tilt
        if (Object.keys(raw.values).length !== 1 || !cap || !grant || raw.axisStep.from !== value ||
            Math.abs(target - value) > 4 || Date.now() < nextTrial) {
          unexpected.push('bad explicit trial')
          return json({ error: 'single-target position unavailable or outside its applied range' }, 400)
        }
        nextTrial = Date.now() + 800
      }
      for (const [key, value] of Object.entries(raw.values)) {
        const bound = ranges[key]
        if (!motionOptIn || !validRange || !Number.isInteger(value) || value < bound.min || value > bound.max) {
          unexpected.push('unvalidated axis write')
          return json({ error: 'fixture control is unavailable or outside its applied range' }, 400)
        }
        if (key === 'pan') pan = value
        else if (key === 'tilt') tilt = value
        else if (key === 'panelPan') panelPan = value
        else if (key === 'panelTilt') panelTilt = value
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
const browserProfile = await fs.mkdtemp(path.join(temp, 'ozl-one-axis-cdp-'))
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
  await exists(rail)
  assert.equal(await js(q(rail) + '.disabled'), true)
  assert.equal(await js('!!' + q('[data-manual-single-target]')), false)
  assert.equal(calls.length, 0)
  await click('[data-op="takeover"]')
  await exists(owned)
  assert.equal(await js('!!' + q('[data-manual-single-target]')), false, 'sealed 1.2.3 has no trial or paired bank')
  assert.equal(await js('!!' + q(cell(20) + ' input')), false)

  await js(q(rail) + '.focus()')
  await key('ArrowRight', 39)
  await until(() => actualAt(16, 131), 'normal target on old contract')
  assert.deepEqual(valueUpdates()[0].values, { pan: 131 })
  assert(!Object.hasOwn(valueUpdates()[0], 'axisStep'))
  cap = true
  panelCap = true
  await exists('[data-manual-single-target]')
  await exists(cell(20) + ' [type=range]')
  await exists(cell(21) + ' [type=range]')
  await click('[data-manual-single-target]')
  assert.equal(await js(q('[data-manual-single-target]') + '.getAttribute("aria-pressed")'), 'true')
  assert.deepEqual(await js('[' + q(rail) + '.min, ' + q(rail) + '.max]'), ['127', '135'])
  assert.equal(valueUpdates().length, 1, 'arming alone did not move either axis')
  await capture('one-target-armed-1366')

  await js(q(rail) + '.focus()')
  await key('End', 35, 'press')
  assert.equal(Number(await js(q(rail) + '.value')), 135)
  assert.equal(valueUpdates().length, 1, 'one trusted release, never movement while holding')
  await key('End', 35, 'release')
  await until(() => actualAt(16, 135), 'adjacent target ack')
  assert.deepEqual(valueUpdates()[1].values, { pan: 135 })
  assert.deepEqual(valueUpdates()[1].axisStep, { from: 131 })
  assert.equal(valueUpdates()[1].leaseToken, token)
  await exists('[data-manual-single-target]')
  assert.equal(await js(q('[data-manual-single-target]') + '.getAttribute("aria-pressed")'), 'false', 'opt-in consumed after one target')
  assert.deepEqual(await js('[' + q(rail) + '.min, ' + q(rail) + '.max]'), ['95', '190'])

  await click('[data-manual-single-target]')
  await js(q(vertical) + '.focus()')
  await key('Home', 36, 'press')
  grant = false
  await gone(vertical)
  await key('Home', 36, 'release')
  assert.equal(valueUpdates().length, 2, 'lost window must not fall back to a smooth or direct write')
  assert.equal(await js(q('[data-manual-single-target]') + '.getAttribute("aria-pressed")'), 'true')
  grant = true
  await exists(vertical)
  for (const address of [18, 19, 23, 28, 29, 30, 31, 32, 33]) {
    assert.equal(await js('!!' + q(cell(address) + ' input')), false)
  }
  const panel = cell(20) + ' [type=range]'
  await js(q(panel) + '.focus()')
  await key('ArrowRight', 39)
  await until(() => actualAt(20, 129), 'panel remains a regular bounded target')
  assert.deepEqual(valueUpdates()[2].values, { panelPan: 129 })
  assert(!Object.hasOwn(valueUpdates()[2], 'axisStep'), 'armed head trial never changes panel semantics')
  assert.equal(pan, 135)
  await until(() => js(q(vertical) + '.disabled === false'), 'next authoritative head frame')
  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 740, deviceScaleFactor: 1, mobile: false })
  await capture('one-target-armed-375')
  await js(q(vertical) + '.focus()')
  await key('ArrowLeft', 37, 'press')
  await click('.show-toolbar__blackout')
  await until(() => !running && !manual, 'fake Blackout')
  await gone('[data-manual-single-target]')
  await key('ArrowLeft', 37, 'release')
  assert.equal(valueUpdates().length, 3, 'stop cancels an armed gesture, without replay')
  assert.deepEqual(errors, [])
  assert.deepEqual(unexpected, [])
  console.log('PASS matched .6.13-derived Studio entry: both capabilities, older helper unchanged, panel never becomes a head trial; explicit short single target, exact expected byte, no action at arm or while held, mode consumed, no fallback on changed authority, Blackout, 1366/375, no real device/network')
} catch (error) {
  await capture('manual-pan-tilt-failure').catch(() => {})
  throw error
} finally {
  if (socket?.readyState === WebSocket.OPEN) { await send('Browser.close').catch(() => {}); socket.close() }
  await Promise.race([exited, sleep(1300)])
  if (child.exitCode === null && !child.killed) child.kill()
  server.closeAllConnections(); server.close()
  const checked = await fs.realpath(browserProfile).catch(() => '')
  if (checked && path.dirname(checked) === temp && /^ozl-one-axis-cdp-[a-z0-9]+$/i.test(path.basename(checked))) {
    await fs.rm(checked, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }).catch(() => {})
  }
}
