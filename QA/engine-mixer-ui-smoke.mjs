import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { serveGeneratedCoverFixture } from './engine-generated-cover-fixture.mjs'
import { defaultConfig } from '../web/src/services/defaults.ts'

if (!process.argv[2]) throw Error('Pass the isolated built Studio renderer path and optionally a screenshot directory')
const dist = await fs.realpath(process.argv[2])
const screenshots = process.argv[3] ? await fs.realpath(process.argv[3]) : null
const requests = [], disallowed = [], foreign = [], errors = [], held = new Set()
let mixer = { ageMs: 0, ch1: .73, ch2: .31, crossfader: .3, crossfaderEnabled: true }
let statusMode = 'ok'
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.woff': 'font/woff' }
const sendJSON = (res, status, body) => res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(body))

function status() {
  return {
    running: false, config: defaultConfig(), profiles: {},
    audio: { enabled: true, available: true, state: 'available', dbFS: -14, level: .88, bass: .56, mid: .39, high: .31, hit: .04, ageMs: 0 },
    decksAgeMs: 0,
    decks: [1, 2].map(deck => ({
      deck, source: 'local', sourceId: 'local:' + deck, playing: deck === 1, cue: false,
      master: deck === 1, lead: deck === 2, bpm: 130, currentBpm: 130, pitch: 0, beat: deck - 1,
      positionMs: 23890, observedAgeMs: 0, at: Date.now(), stale: false,
    })),
    deckMediaV1: { decks: [1, 2].map(deck => ({
      deck, sourceId: 'local:' + deck, generation: 'test-generation-' + deck, ageMs: 0,
      title: 'Mixer test track ' + deck, artist: 'Synthetic QA', key: deck === 1 ? '5A' : '2A',
      deckColor: deck === 1 ? '#a0e35a' : '#659cff', durationMs: 240000, artwork: false, waveform: false,
    })) },
    ...(mixer === undefined ? {} : { engine: { deckMixer: { source: 'nh10-planck', ...mixer } } }),
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1')
  if (req.method !== 'GET' || +req.headers['content-length'] > 0 || req.headers.authorization) {
    disallowed.push(req.method + ' ' + url.pathname)
    return res.writeHead(405).end()
  }
  if (url.pathname.startsWith('/api/')) {
    requests.push(url.pathname)
    if (url.pathname === '/api/status') {
      if (statusMode === 'hold') {
        held.add(res)
        res.on('close', () => held.delete(res))
        return
      }
      return statusMode === 'offline' ? sendJSON(res, 503, { error: 'Synthetic disconnect' }) : sendJSON(res, 200, status())
    }
    if (url.pathname === '/api/profiles') return sendJSON(res, 200, [])
    if (serveGeneratedCoverFixture(req, res, url, ['neutral', '5A', '2A'])) return
    if (url.pathname === '/api/info') return sendJSON(res, 200, { version: '0.6.20-mixer-fixture' })
    disallowed.push(url.pathname)
    return res.writeHead(404).end()
  }
  const rel = url.pathname === '/' ? 'index.html' : /^\/assets\/[\w.-]+\.(?:css|js|woff2?)$/.test(url.pathname) ? url.pathname.slice(1) : null
  if (!rel) return res.writeHead(404).end()
  try {
    const file = await fs.realpath(path.join(dist, rel))
    if (!file.startsWith(dist + path.sep)) return res.writeHead(403).end()
    res.writeHead(200, { 'Content-Type': mime[path.extname(file)] }).end(await fs.readFile(file))
  } catch {
    res.writeHead(404).end()
  }
})
await new Promise((resolve, reject) => {
  server.once('error', reject)
  server.listen(0, '127.0.0.1', resolve)
})
const origin = 'http://127.0.0.1:' + server.address().port
const tmp = await fs.realpath(os.tmpdir())
const profile = await fs.mkdtemp(path.join(tmp, 'ozl-mixer-ui-'))
const edge = path.join(process.env['ProgramFiles(x86)'] || 'C:/Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe')
const child = spawn(edge, [
  '--headless', '--disable-gpu', '--disable-background-networking', '--disable-component-update', '--disable-sync',
  '--disable-extensions', '--no-first-run', '--no-default-browser-check', '--no-proxy-server',
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
  '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank',
], { windowsHide: true, stdio: 'ignore' })
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const exited = new Promise(resolve => { child.once('exit', resolve); child.once('error', resolve) })
const pending = new Map()
let serial = 0, ws, browserEndpoint

async function until(probe, label) {
  const end = performance.now() + 8000
  do {
    const result = await probe()
    if (result) return result
    await sleep(35)
  } while (performance.now() < end)
  throw Error('Timed out: ' + label)
}

function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++serial
    const timeout = setTimeout(() => { pending.delete(id); reject(Error('CDP timeout: ' + method)) }, 5000)
    pending.set(id, reply => { clearTimeout(timeout); reply.error ? reject(Error(reply.error.message)) : resolve(reply.result) })
    ws.send(JSON.stringify({ id, method, params }))
  })
}

async function js(expression) {
  const result = await send('Runtime.evaluate', { expression, returnByValue: true })
  if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text)
  return result.result.value
}

function readUI() {
  const by = selector => document.querySelector(selector)
  const box = el => el ? (({ x, y, width, height }) => ({ x, y, width, height }))(el.getBoundingClientRect()) : null
  const readTrack = el => {
    if (!el) return null
    const indicator = el.querySelector('.eos-mixer-track__indicator')
    const previous = el.nextElementSibling
    return {
      box: box(el), rail: box(el.querySelector('.eos-mixer-track__rail')), indicator: box(indicator),
      prev: box(previous), prevText: previous?.textContent.trim() ?? null,
      prevClips: previous ? previous.scrollWidth > previous.clientWidth + 1 : false,
      color: indicator ? getComputedStyle(indicator).backgroundColor : null,
      cursor: getComputedStyle(el).cursor,
      value: el.getAttribute('aria-valuenow'), valueText: el.getAttribute('aria-valuetext'), label: el.getAttribute('aria-label'),
      role: el.getAttribute('role'), disabled: el.getAttribute('data-mixer-disabled'),
      interactive: el.tabIndex >= 0 || el.matches('input, button, [contenteditable="true"]'),
    }
  }
  return {
    tracks: Array.from(document.querySelectorAll('[data-mixer-track]'), readTrack),
    viewport: innerWidth, pageWidth: document.documentElement.scrollWidth,
    decks: box(by('.eos__decks')), waveStart: box(by('.eos__waves')),
    axes: by('.eos__xfader-axis')?.textContent.replace(/\s/g, '') ?? null,
    off: by('.eos__xfader-off')?.textContent.trim() ?? null,
    caption: by('.eos__xfader-label')?.textContent.trim() ?? null,
    roleLabels: Array.from(document.querySelectorAll('.eos__deck-state'), x => x.textContent.trim()),
    headOverflow: Array.from(document.querySelectorAll('.eos__deck-head'), x => x.scrollWidth - x.clientWidth),
    liveDecks: document.querySelectorAll('[data-deck][data-live="true"]').length,
    beatTicks: document.querySelectorAll('.eos__beat-tick').length,
    lanes: document.querySelectorAll('.eos__waves .eos__lane').length,
    meters: document.querySelectorAll('#eos-mix [role="meter"]').length,
    theme: document.documentElement.dataset.theme ?? null,
  }
}

const ui = () => js('(' + readUI.toString() + ')()')
const expectValues = (expected, label) => until(async () => {
  const view = await ui()
  return view.tracks.length === 3 && expected.every((value, i) =>
    view.tracks[i].value === (value === null ? null : String(Math.round(value * 100)))) && view
}, label)

function measurable(view, values) {
  for (const [i, track] of view.tracks.entries()) {
    assert.equal(track.interactive, false, 'readouts do not enter the tab order')
    assert.equal(track.cursor, 'default')
    assert.equal(track.role, values[i] === null ? 'img' : 'meter')
    if (values[i] === null) {
      assert.equal(track.indicator, null, 'no fake fill or thumb')
    } else if (i < 2) {
      assert(Math.abs(track.indicator.width - track.rail.width * values[i]) < .16, 'physical channel width')
    } else {
      const center = track.indicator.x + track.indicator.width / 2
      assert(Math.abs(center - (track.rail.x + track.rail.width * values[i])) < .16, 'physical thumb relative to actual rail')
      assert(track.indicator.x >= track.box.x && track.indicator.x + track.indicator.width <= track.box.x + track.box.width,
        'thumb stays inside the track at both end stops')
    }
  }
}

async function open(width, height, paper = false) {
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
  await send('Page.navigate', { url: origin + (paper ? '/?paper' : '/') })
  await until(() => js('!!document.querySelector(\'.rail__btn[aria-label="Engine OS"]\')'), 'Engine OS entry')
  await js('document.querySelector(\'.rail__btn[aria-label="Engine OS"]\').click()')
  await until(() => js('!!document.querySelector(\'[data-testid="engine-os"]\')'), 'actual Engine OS panel')
}

async function shot(name, view) {
  if (!screenshots) return
  const { x, y, width } = view.decks
  const screenshot = await send('Page.captureScreenshot', {
    format: 'png', captureBeyondViewport: false,
    clip: { x, y, width, height: view.waveStart.y - y + 32, scale: 1 },
  })
  await fs.writeFile(path.join(screenshots, name + '.png'), Buffer.from(screenshot.data, 'base64'))
}

try {
  const [port, endpoint] = await until(async () => {
    try {
      const fields = (await fs.readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).trim().split(/\r?\n/)
      return /^\d{4,5}$/.test(fields[0]) && /^\/devtools\/browser\/[0-9a-f-]{36}$/.test(fields[1]) ? fields : null
    } catch { return null }
  }, 'private Edge CDP')
  browserEndpoint = 'ws://127.0.0.1:' + port + endpoint
  const tabs = await fetch('http://127.0.0.1:' + port + '/json/list').then(res => res.json())
  ws = new WebSocket(tabs.find(tab => tab.type === 'page').webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject })
  ws.onmessage = e => {
    const event = JSON.parse(e.data)
    if (event.id) { pending.get(event.id)?.(event); pending.delete(event.id); return }
    if (event.method === 'Runtime.exceptionThrown') errors.push(event.params.exceptionDetails.text)
    if (event.method === 'Fetch.requestPaused') {
      const { requestId, request } = event.params
      const url = new URL(request.url)
      if (url.origin === origin || url.protocol === 'data:') void send('Fetch.continueRequest', { requestId }).catch(() => {})
      else { foreign.push(url.protocol + '//' + url.host); void send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }).catch(() => {}) }
    }
  }
  await send('Page.enable')
  await send('Runtime.enable')
  await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] })
  await send('Page.addScriptToEvaluateOnNewDocument', { source: 'if (location.origin === ' + JSON.stringify(origin) + ') {' +
    'const paper = new URLSearchParams(location.search).has("paper");' +
    'localStorage.setItem("ozldmx.appearance.migrated","0.5.2-ny27");' +
    'localStorage.setItem("ozldmx.appearance", JSON.stringify({theme:paper?"paper":"engine-dj",lang:paper?"en":"ru"}));}' })

  await open(1366, 768)
  let view = await expectValues([.73, .31, .3], 'independent fresh channel and crossfader positions')
  measurable(view, [.73, .31, .3])
  assert.deepEqual(view.tracks.slice(0, 2).map(t => t.color), ['rgb(160, 227, 90)', 'rgb(101, 156, 255)'])
  assert.deepEqual(view.roleLabels, ['Играет', 'Пауза'])
  assert.deepEqual([view.lanes, view.beatTicks, view.meters], [2, 8, 5])
  assert.equal(view.axes, 'LR')
  assert.equal(view.caption, 'X-Fader')
  assert.equal(view.off, null)
  assert.equal(view.tracks[2].valueText, '30% от левого края')
  await shot('engine-mixer-1366', view)

  mixer = { ageMs: 0, ch1: 0, ch2: 1, crossfader: 0 }
  view = await expectValues([0, 1, 0], 'real zero/minimum, one/maximum and unset enable switch')
  measurable(view, [0, 1, 0])
  assert.equal(view.off, null, 'an unknown mode must not set the Off badge')
  assert.equal(view.tracks[2].disabled, null)
  mixer = { ageMs: 0, ch1: .22, ch2: .45, crossfader: 1 }
  measurable(await expectValues([.22, .45, 1], 'physical right end stop'), [.22, .45, 1])
  mixer = { ageMs: 0, ch1: .25, ch2: .6, crossfader: .5, crossfaderEnabled: true }
  measurable(await expectValues([.25, .6, .5], 'physical center detent'), [.25, .6, .5])

  mixer = { ageMs: 0, ch1: .48, ch2: .9, crossfader: .82, crossfaderEnabled: false, crossfaderReverse: true }
  view = await expectValues([.48, .9, .82], 'disabled but real non-centered physical position')
  measurable(view, [.48, .9, .82])
  assert.equal(view.off, 'Выкл.')
  assert.equal(view.tracks[2].disabled, 'true')
  assert.equal(view.tracks[2].valueText, '82% от левого края, кроссфейдер выключен')
  const { x, y, width } = view.tracks[2].box
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x + width * .2, y: y + 6, button: 'left', buttons: 1, clickCount: 1 })
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x + width * .7, y: y + 6, button: 'left', buttons: 1 })
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x + width * .7, y: y + 6, button: 'left', clickCount: 1 })
  assert.equal((await ui()).tracks[2].value, '82', 'mouse/drag cannot change anything')
  await shot('engine-mixer-off-1366', view)

  mixer = { ageMs: 0, ch1: .42, ch2: '0.88', crossfader: 1.01, crossfaderEnabled: 'false' }
  view = await expectValues([.42, null, null], 'independent field validation')
  measurable(view, [.42, null, null])
  assert.equal(view.off, null)
  assert.match(view.tracks[1].label, /нет свежих данных$/)

  mixer = { ageMs: 900, ch1: .21, ch2: .13, crossfader: .79, crossfaderEnabled: false }
  await expectValues([.21, .13, .79], 'fresh sample before suspended requests')
  statusMode = 'hold'
  try {
    view = await expectValues([null, null, null], 'expire between polls even with fresh deck clock')
    assert.equal(view.liveDecks, 2)
    assert.equal(view.off, null)
  } finally {
    statusMode = 'ok'
    for (const res of held) sendJSON(res, 200, status())
  }
  mixer = { ageMs: 1500, ch1: .25, ch2: .83, crossfader: .5, crossfaderEnabled: false }
  await sleep(280)
  assert.equal((await ui()).tracks[0].value, null, 'another stale payload cannot revive the faders')
  mixer = { source: 'inferred-audio', ageMs: 0, ch1: 1, ch2: 1, crossfader: 1, crossfaderEnabled: false }
  await sleep(280)
  assert.equal((await ui()).tracks[0].value, null, 'unattributed positions must remain unavailable')
  mixer = undefined
  await sleep(220)
  view = await expectValues([null, null, null], 'legacy payload has no fader state')
  measurable(view, [null, null, null])
  await shot('engine-mixer-unavailable-1366', view)

  mixer = { ageMs: 0, ch1: .65, ch2: .18, crossfader: .74, crossfaderEnabled: true }
  await expectValues([.65, .18, .74], 'recovered sample')
  statusMode = 'offline'
  view = await expectValues([null, null, null], 'hard disconnect clears last values')
  assert.equal(view.liveDecks, 0)
  statusMode = 'ok'
  mixer = { ageMs: 0, ch1: .8, ch2: .36, crossfader: .61, crossfaderEnabled: false }
  for (const width of [375, 320]) {
    await open(width, 820, true)
    view = await expectValues([.8, .36, .61], 'paper/mobile positions at ' + width)
    measurable(view, [.8, .36, .61])
    assert.equal(view.theme, 'paper')
    assert.equal(view.off, 'Off')
    assert.equal(view.tracks[2].valueText, '61% from left, crossfader is off')
    assert.equal(view.tracks[0].label, 'Channel 1 fader position')
    assert.equal(view.pageWidth, width)
    assert(view.headOverflow.every(x => x <= 1), 'compact heads at ' + width + ': ' + JSON.stringify(view.headOverflow))
    assert(view.tracks.slice(0, 2).every(track =>
      track.prev.x >= track.box.x + track.box.width && track.prev.x - (track.box.x + track.box.width) <= 6),
    'each bar remains directly to the left of its playback label')
    assert(view.tracks.slice(0, 2).every(track => !track.prevClips), 'compact view does not clip Play/Pause text')
    const center = view.tracks[2].box.x + view.tracks[2].box.width / 2
    assert(Math.abs(center - (view.decks.x + view.decks.width / 2)) < .15, 'shared crossfader stays centered between the decks')
    await shot('engine-mixer-' + width, view)
  }
  assert(requests.includes('/api/status'))
  assert.deepEqual(disallowed, [])
  assert.deepEqual(foreign, [])
  assert.deepEqual(errors, [])
  console.log('PASS Studio Engine OS 1366 RU/dark, 375/320 EN/paper; exact physical fader values, disabled/partial/stale/legacy/disconnect/reconnect; no writes or network outside fixture')
} finally {
  for (const res of held) res.destroy()
  server.closeAllConnections()
  await new Promise(resolve => server.close(resolve))
  if (browserEndpoint) await new Promise(resolve => {
    const browser = new WebSocket(browserEndpoint)
    const done = () => { clearTimeout(timer); browser.close(); resolve() }
    const timer = setTimeout(done, 2000)
    browser.onopen = () => browser.send(JSON.stringify({ id: 1, method: 'Browser.close' }))
    browser.onmessage = done
    browser.onerror = done
    browser.onclose = done
  })
  ws?.close()
  await Promise.race([exited, sleep(1400)])
  if (child.exitCode === null && child.signalCode === null) child.kill()
  await Promise.race([exited, sleep(1400)])
  const resolved = await fs.realpath(profile).catch(() => '')
  if (path.dirname(resolved) === tmp && path.basename(resolved).startsWith('ozl-mixer-ui-')) {
    try { await fs.rm(resolved, { recursive: true, force: true, maxRetries: 7, retryDelay: 200 }) } catch (error) {
      console.warn('Could not remove the isolated Edge profile:', error.code)
    }
  }
}
