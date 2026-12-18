import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { serveGeneratedCoverFixture } from './engine-generated-cover-fixture.mjs'
import { deflateSync } from 'node:zlib'
import { defaultConfig } from '../web/src/services/defaults.ts'

if (!process.argv[2]) throw Error('Pass an isolated Studio renderer and optionally a screenshot directory')
const dist = await fs.realpath(process.argv[2])
const screenshots = process.argv[3] ? await fs.realpath(process.argv[3]) : null
const requests = [], disallowed = [], foreign = [], errors = [], held = new Set()
const baseline = process.env.OZL_EXPECT_ENGINE_BLINK === '1'
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.woff': 'font/woff' }
let phase = 'normal', epoch = 'a'.repeat(32) + ':1', wantWave = false, changedClock = false, blockedNewArt = 0
let releaseLate
const late = new Promise(resolve => { releaseLate = resolve })
const waveBands = Buffer.alloc(128 * 3)
for (let n = 0; n < 128; n++) {
  waveBands[3 * n] = 40 + n; waveBands[3 * n + 1] = 250 - n; waveBands[3 * n + 2] = 100
}

function makePNG(rgb) {
  function chunk(name, bytes) {
    const data = Buffer.concat([Buffer.from(name), bytes]), head = Buffer.alloc(4), tail = Buffer.alloc(4)
    let crc = 0xffffffff
    for (const v of data) {
      crc ^= v
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0)
    }
    head.writeUInt32BE(bytes.length)
    tail.writeUInt32BE((crc ^ 0xffffffff) >>> 0)
    return Buffer.concat([head, data, tail])
  }
  return Buffer.concat([
    Buffer.from([137,80,78,71,13,10,26,10]),
    chunk('IHDR', Buffer.from([0,0,0,1,0,0,0,1,8,2,0,0,0])),
    chunk('IDAT', deflateSync(Buffer.from([0, ...rgb]))), chunk('IEND', Buffer.alloc(0)),
  ])
}
const PNG = [[155, 225, 64], [54, 142, 253], [238, 159, 70]].map(makePNG)

function status() {
  const generation = phase === 'new' ? 'same_title_reloaded' : (phase === 'next' || phase === 'zero') ? 'next_song' : 'stable_a'
  const title = phase === 'next' || phase === 'zero' ? 'Next track A' : 'Known track A'
  const deckA = { deck: 1, source: 'local', sourceId: 'local:1', at: phase === 'zero' ? 230 : changedClock ? 200 : 100,
    bpm: 126, currentBpm: 130, beat: phase === 'zero' ? 0 : 2, observedAgeMs: 0, stale: false,
    positionMs: phase === 'zero' ? 0 : 23800, positionValid: phase === 'zero' ? true : undefined,
    cue: false, playing: false, master: true }
  const deckB = { ...deckA, deck: 2, sourceId: 'local:2', at: 302, bpm: 135, currentBpm: 136, beat: 1,
    positionMs: 91300, positionValid: undefined, playing: false, master: false, lead: true }
  const realA = { deck: 1, sourceId: 'local:1', generation, title, artist: 'Synthetic Alpha', key: '3A',
    artwork: true, waveform: wantWave, ageMs: 0, durationMs: 240000, deckColor: '#a0e35a' }
  const realB = { ...realA, deck: 2, sourceId: 'local:2', generation: 'stable_b', title: 'Independent track B',
    artist: 'Synthetic Beta', key: '10B', deckColor: '#659cff', waveform: true }
  let decks = [deckA, deckB], tracks = [realA, realB], clockBound = tracks
  if (phase === 'gap') {
    decks = [{ ...deckA, stale: true, bpm: 0, currentBpm: 0, beat: 0, positionMs: 0 }, deckB]
    tracks = [{ ...realA, title: '', artist: '', key: '', waveform: undefined, artwork: undefined, deckColor: '' }, realB]
    clockBound = [realB]
  } else if (phase === 'missing') {
    tracks = clockBound = [realB]
  }
  const mixer = { source: 'nh10-planck', ageMs: 0, ch1: phase === 'zero' ? 0 : .73, ch2: .37,
    crossfader: phase === 'zero' ? 0 : .4, crossfaderEnabled: phase !== 'zero' }
  return {
    config: defaultConfig(), running: false, profiles: {}, decksAgeMs: 0, decks,
    deckMediaV1: { decks: clockBound },
    deckPresentationV1: { epoch, decks: tracks },
    engine: phase === 'gap' ? {} : { deckMixer: mixer },
  }
}

const reply = (res, type, body, code = 200) => {
  if (!res.destroyed) res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' }).end(body)
}
const json = (res, body, code) => reply(res, 'application/json', JSON.stringify(body), code)
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1')
  const route = url.pathname
  if (req.method !== 'GET' || +req.headers['content-length'] > 0 || req.headers.authorization ||
      req.headers.range || (route.startsWith('/api/') && url.search)) {
    disallowed.push(req.method + ' ' + route)
    return res.writeHead(405).end()
  }
  if (route === '/api/status') return phase === 'offline' ? json(res, { error: 'isolated fixture disconnect' }, 503) : json(res, status())
  if (route === '/api/info') return json(res, { version: 'synthetic-engine-continuity' })
  if (route === '/api/profiles') return json(res, [])
  if (serveGeneratedCoverFixture(req, res, url, ['neutral', '3A', '10B'])) return
  const match = /^\/api\/engine-media\/([12])\/(stable_a|stable_b|same_title_reloaded|next_song)\/(artwork|waveform)$/.exec(route)
  if (match) {
    const id = Number(match[1]), generation = match[2], kind = match[3]
    requests.push({ id, generation, kind, epoch })
    if (kind === 'artwork') {
      if (generation === 'same_title_reloaded') { blockedNewArt++; await late }
      return reply(res, 'image/png', PNG[id === 2 ? 1 : generation === 'next_song' ? 2 : 0])
    }
    return json(res, { version: 1, deck: id, sourceId: 'local:' + id, generation,
      durationMs: 240000, coverageMs: 240000, binsPerSecond: 128 / 240,
      bands: waveBands.toString('base64'), encoding: 'uint8', kind: 'native-overview' })
  }
  if (route.startsWith('/api/')) { disallowed.push(route); return res.writeHead(404).end() }
  const rel = route === '/' ? 'index.html' : /^\/assets\/[\w.-]+\.(?:css|js|woff2?)$/.test(route) ? route.slice(1) : null
  if (!rel) return res.writeHead(404).end()
  try {
    const file = await fs.realpath(path.join(dist, rel))
    if (!file.startsWith(dist + path.sep)) return res.writeHead(403).end()
    res.writeHead(200, { 'Content-Type': mime[path.extname(file)] }).end(await fs.readFile(file))
  } catch { res.writeHead(404).end() }
})
await new Promise((resolve, reject) => {
  server.once('error', reject)
  server.listen(0, '127.0.0.1', resolve)
})
const origin = 'http://127.0.0.1:' + server.address().port
const tmp = await fs.realpath(os.tmpdir())
const profile = await fs.mkdtemp(path.join(tmp, 'ozl-continuity-ui-'))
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

function read() {
  const fromDeck = id => {
    const deck = document.querySelector('.eos__deck[data-deck="' + id + '"]')
    if (!deck) return null
    const lane = document.querySelector('.eos__lane[data-deck="' + id + '"]')
    return {
      art: deck.querySelector('img.eos__deck-cover:not([data-generated-cover])')?.getAttribute('src') ?? null,
      generated: deck.querySelector('[data-generated-cover]')?.getAttribute('data-generated-cover') ?? null,
      title: deck.querySelector('.eos__track-name')?.textContent.trim() ?? null,
      key: deck.querySelector('.eos__meta-key')?.textContent.trim() ?? null,
      bpm: deck.querySelector('.eos__meta-bpm')?.textContent.trim() ?? null,
      time: deck.querySelector('.eos__meta-time')?.textContent.trim() ?? null,
      transport: deck.querySelector('.eos__deck-state')?.textContent.trim() ?? null,
      live: deck.dataset.live,
      stale: deck.dataset.deckStale === 'true',
      load: !!deck.querySelector('.eos__skeleton'),
      fader: deck.querySelector('[data-mixer-track="channel"]')?.getAttribute('aria-valuenow') ?? null,
      faderStale: deck.querySelector('[data-mixer-stale="true"]') !== null,
      faderLeft: (deck.querySelector('[data-mixer-track="channel"]')?.nextElementSibling?.classList.contains('eos__deck-state')) ?? false,
      head: lane?.querySelector('.eos__playhead')?.getAttribute('x1') ?? null,
      wave: !!lane?.querySelector('[data-native-wave]'),
    }
  }
  return { a: fromDeck(1), b: fromDeck(2), width: document.documentElement.scrollWidth }
}
const ui = () => js('(' + read.toString() + ')()')
const page = label => until(async () => {
  const state = await ui()
  return state.a && state.b && state
}, label)
const readWhen = (pred, label) => until(async () => { const s = await ui(); return s.a && s.b && pred(s) && s }, label)

async function capture(filename) {
  if (!screenshots) return
  const shot = await send('Page.captureScreenshot', { format: 'png' })
  await fs.writeFile(path.join(screenshots, filename + '.png'), Buffer.from(shot.data, 'base64'))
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
  await send('Page.addScriptToEvaluateOnNewDocument', { source: 'if (location.origin === ' + JSON.stringify(origin) + ') localStorage.setItem("ozldmx.pollMs", "100")' })
  await send('Emulation.setDeviceMetricsOverride', { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false })
  await send('Page.navigate', { url: origin + '/' })
  const rail = JSON.stringify('.rail__btn[aria-label="Engine OS"]')
  await until(() => js('!!document.querySelector(' + rail + ')'), 'actual Engine OS navigation')
  await js('document.querySelector(' + rail + ').click()')
  const first = await readWhen(view => view.a.art && view.b.art, 'two independent loaded deck covers')
  wantWave = true
  const waves = await readWhen(view => view.a.art && view.a.wave, 'native waveform becoming ready')
  phase = 'gap'
  if (baseline) {
    assert.notEqual(waves.a.art, first.a.art, 'old aggregate asset key replaced a loaded cover')
    const dropped = await readWhen(view => !view.a.art && view.a.key === '--' && view.a.live === 'false', 'old blink from brief blank')
    assert.equal(dropped.b.art, first.b.art)
    console.log('PASS reproduces 0.6.22: waveform readiness causes an unnecessary cover reload and a brief empty/stale status blanks Deck A.')
  } else {
    assert.equal(waves.a.art, first.a.art, 'wave availability must not replace the loaded cover')
    assert.equal(waves.b.art, first.b.art)
    assert.equal(requests.filter(r => r.id === 1 && r.kind === 'artwork').length, 1)
    const heldA = await readWhen(view => view.a.stale && view.a.faderStale, 'brief verified stale snapshot')
    assert.deepEqual([heldA.a.title, heldA.a.art, heldA.a.key, heldA.a.time, heldA.a.bpm, heldA.a.head],
      [first.a.title, first.a.art, first.a.key, first.a.time, first.a.bpm, waves.a.head])
    assert.equal(heldA.a.fader, '73')
    assert.equal(heldA.b.art, first.b.art)
    assert(heldA.a.wave && !heldA.a.load)
    await capture('confirmed-gap-1366')
    const expired = await readWhen(view => !view.a.art && !view.a.wave && view.a.key === '--' && !view.a.fader &&
      view.a.live === 'false', 'expire the held values without blessing repeated blanks')
    assert.equal(expired.b.art, first.b.art)
    assert(!expired.a.load, 'background gaps never restart a skeleton')
    assert(expired.a.generated === null || expired.a.generated === 'neutral', 'expiry never keeps a stale keyed thumbnail')

    phase = 'normal'
    const recovered = await readWhen(view => view.a.title === first.a.title && view.a.art && !view.a.stale, 'same-generation refresh')
    assert.equal(recovered.b.art, first.b.art)
    assert(!recovered.a.load)
    phase = 'missing'
    await readWhen(view => !view.a.art && view.a.title !== first.a.title, 'lost native identity clears old art and title immediately')
    phase = 'new'
    const newA = await readWhen(view => view.a.title === first.a.title && !view.a.art && view.a.head === null &&
      view.a.time !== first.a.time && blockedNewArt > 0, 'same-title new generation has no old clock or artwork')
    assert.equal(newA.b.art, first.b.art)
    phase = 'next'
    changedClock = true
    const nextA = await readWhen(view => view.a.title === 'Next track A' && view.a.art && view.a.wave, 'newest generation wins')
    releaseLate()
    await sleep(260)
    assert.equal((await page('after late asset')).a.art, nextA.a.art)
    assert.equal((await ui()).b.art, first.b.art)

    // Reuse the source and generation deliberately at another endpoint.
    const prevEpochArt = nextA.a.art
    epoch = 'b'.repeat(32) + ':3'
    const swapped = await readWhen(view => view.a.title === 'Next track A' && view.a.art != null &&
      view.a.art !== prevEpochArt, 'verified endpoint change replaces identity-bound asset')
    assert.notEqual(swapped.b.art, first.b.art)
    phase = 'zero'
    const zero = await readWhen(view => view.a.time === '0:00' && view.a.fader === '0' &&
      view.a.transport === 'Пауза' && view.a.head === '0', 'genuine zero, stopped deck and independent fader zero')
    assert.equal(zero.b.title, 'Independent track B')
    assert(!zero.a.stale)
    assert(zero.a.faderLeft && zero.b.faderLeft)
    await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 780, deviceScaleFactor: 1, mobile: false })
    assert.equal((await ui()).width, 375)
    await capture('confirmed-375')
    phase = 'offline'
    await readWhen(view => !view.a.art && !view.b.art && !view.a.fader && !view.b.fader && !view.a.wave, 'real disconnect drops all scoped state')
    console.log('PASS live renderer: artwork/wave independence, bounded stale same-generation frame, expiry, missing ID, late asset, second deck, endpoint, valid zero/Pause, and 375px. Zero writes.')
  }
  assert.deepEqual(disallowed, [])
  assert.deepEqual(foreign, [])
  assert.deepEqual(errors, [])
} finally {
  releaseLate()
  for (const res of held) res.destroy()
  server.closeAllConnections()
  await new Promise(resolve => server.close(resolve))
  ws?.close()
  if (browserEndpoint) {
    const browser = new WebSocket(browserEndpoint)
    browser.onopen = () => browser.send(JSON.stringify({ id: 1, method: 'Browser.close' }))
    browser.onerror = () => {}
    await Promise.race([exited, sleep(650)])
    browser.close()
  }
  if (child.exitCode === null) child.kill()
  await Promise.race([exited, sleep(1200)])
  child.unref()
  const resolved = await fs.realpath(profile).catch(() => '')
  if (path.dirname(resolved) === tmp && /^ozl-continuity-ui-[a-z0-9]+$/i.test(path.basename(resolved))) {
    try { await fs.rm(resolved, { recursive: true, force: true, maxRetries: 2, retryDelay: 150 }) } catch {
      // Edge can detach on Windows. Restrict fallback cleanup to the
      // exact command line for the disposable test profile we created.
      const stop = [
        "$pattern = '--user-data-dir=\"?'+[Regex]::Escape($env:OZL_TEST_EDGE_PROFILE)+'(?:\"|\\s|$)'",
        "Get-CimInstance Win32_Process -Filter \"Name='msedge.exe'\" | Where-Object { $_.CommandLine -match $pattern } |",
        "ForEach-Object { Stop-Process -Id $_.ProcessId -ErrorAction SilentlyContinue }",
      ].join('\n')
      const cleaner = spawn('powershell.exe', ['-NoProfile', '-Command', stop], {
        windowsHide: true, stdio: 'ignore', env: { ...process.env, OZL_TEST_EDGE_PROFILE: resolved },
      })
      await Promise.race([new Promise(resolve => { cleaner.once('exit', resolve); cleaner.once('error', resolve) }), sleep(5000)])
      if (cleaner.exitCode === null && cleaner.signalCode === null) cleaner.kill()
      await fs.rm(resolved, { recursive: true, force: true, maxRetries: 4, retryDelay: 180 }).catch(() => {})
    }
  }
}
