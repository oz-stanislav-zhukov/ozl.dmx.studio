import { mountManualFixture } from '/assets/fixture-manual.js'

const root = document.querySelector('#decks')
const template = document.querySelector('#deck-card')
const output = document.querySelector('#output')
const link = document.querySelector('#link-state')
const cards = new Map()
let csrf = ''
let signedOut = false

function text(el, value) {
  if (el.textContent !== value) el.textContent = value
}

async function request(path, payload) {
  const mutation = payload !== undefined
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 3600)
  try {
    const response = await fetch(path, {
      method: mutation ? 'POST' : 'GET',
      headers: mutation ? { 'Content-Type': 'application/json', 'X-Ozl-CSRF': csrf } : {},
      body: mutation ? JSON.stringify(payload) : undefined, credentials: 'same-origin', mode: 'same-origin',
      redirect: 'error', cache: 'no-store', signal: controller.signal, keepalive: payload?.op === 'release',
    })
    if (response.status === 401) {
      signedOut = true
      location.replace('/')
    }
    if (!response.ok) throw new Error('Request not confirmed')
    return await response.json()
  } finally {
    clearTimeout(timer)
  }
}

const fixture = mountManualFixture(document.querySelector('#manual-fixture'), data => request('/api/operator/fixture', data))
document.querySelector('#logout').addEventListener('click', async event => {
  const button = event.currentTarget
  button.disabled = true
  try {
    await request('/api/operator/logout', {})
    signedOut = true
    location.replace('/')
  } catch {
    button.disabled = false
    text(link, 'Выход из сессии не подтверждён.')
  }
})

function card(id) {
  if (cards.has(id)) return cards.get(id)
  const element = template.content.firstElementChild.cloneNode(true)
  const fields = Object.fromEntries([...element.querySelectorAll('[data-field]')].map(el => [el.dataset.field, el]))
  const entry = { element, fields, binding: '', controller: null, art: '', wave: null, position: null }
  text(fields.id, 'Дека ' + id)
  root.append(element)
  cards.set(id, entry)
  entry.resize = new ResizeObserver(() => draw(entry))
  entry.resize.observe(fields.wave.parentElement)
  return entry
}

function clearAssets(c) {
  c.controller?.abort()
  c.controller = null
  if (c.art) URL.revokeObjectURL(c.art)
  c.art = ''
  c.wave = null
  c.fields.cover.dataset.art = 'false'
  c.fields.image.removeAttribute('src')
  c.fields.wave.hidden = true
  delete c.fields.wave.dataset.kind
  c.fields['wave-note'].hidden = false
}

function positionText(ms) {
  if (!Number.isFinite(ms)) return 'н/д'
  const seconds = Math.floor(Math.abs(ms) / 1000)
  return (ms < 0 ? '−' : '') + Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
}

function draw(c) {
  if (!c.wave) return
  const canvas = c.fields.wave
  const px = Math.min(devicePixelRatio || 1, 2)
  const w = Math.round(canvas.clientWidth * px)
  const h = Math.round(canvas.clientHeight * px)
  if (!w || !h) return
  if (canvas.width !== w) canvas.width = w
  if (canvas.height !== h) canvas.height = h
  const g = canvas.getContext('2d')
  if (!g) return
  g.clearRect(0, 0, w, h)
  const { count, duration, coverage, layers } = c.wave
  const extent = w * Math.min(1, coverage / duration)
  const columns = Math.max(1, Math.min(384, Math.floor(extent / 2), count))
  const colors = layers.length === 3 ? ['#528af4', '#45c88f', '#d6f5e7'] : ['#62d6a6']
  for (let i = 0; i < layers.length; i++) {
    const layer = layers[i]
    g.fillStyle = colors[i]
    for (let x = 0; x < columns; x++) {
      const lo = Math.floor(x * count / columns)
      const hi = Math.ceil((x + 1) * count / columns)
      let peak = 0
      for (let j = lo; j < hi; j++) peak = Math.max(peak, layer[j])
      const half = peak * h * .43 / 255
      const left = x * extent / columns
      const width = Math.min(extent - left, Math.max(1, extent / columns - px / 2))
      if (half > 0) g.fillRect(left, h / 2 - half, width, half * 2)
    }
  }
  if (Number.isFinite(c.position) && c.position >= 0 && c.position <= duration) {
    g.fillStyle = '#fff'
    g.fillRect(Math.min(w - px, c.position / duration * w), 0, px, h)
  }
}

function unpackWave(packet, ref, id) {
  if (packet?.version !== 1 || packet.deck !== id || packet.sourceId !== 'local:' + id ||
      packet.generation !== ref.generation || packet.encoding !== 'uint8') return null
  const duration = packet.durationMs
  const hz = packet.binsPerSecond
  if (!Number.isFinite(duration) || duration < 1 || duration > 21600000 || !Number.isFinite(hz) || hz <= 0 || hz > 160) return null
  const native = packet.kind === 'native-overview'
  const coverage = native ? packet.coverageMs : duration
  if (native) {
    if (!Number.isFinite(coverage) || coverage <= 0 || !Number.isFinite(ref.durationMs) || ref.durationMs <= 0 ||
        Math.abs(ref.durationMs - duration) > 250 || packet.peaks !== undefined || packet.rms !== undefined ||
        (Math.abs(coverage - duration) > 100 && Math.abs(coverage - Math.floor(duration / 1000) * 1000) > .125)) return null
  } else if (packet.kind !== undefined || packet.coverageMs !== undefined || hz < 1) return null

  const measuredBins = coverage / 1000 * hz
  const validCount = n => n >= 2 && n <= 180000 && (native
    ? Math.abs(n - measuredBins) <= n * 1e-6
    : Math.abs(n - Math.ceil(measuredBins)) <= 1)
  if (typeof packet.bands === 'string') {
    if (packet.bands.length > 720000 || packet.bands.length % 4 || !/^[A-Za-z0-9+/]+$/.test(packet.bands)) return null
    const count = packet.bands.length / 4
    if (!validCount(count)) return null
    const bytes = atob(packet.bands)
    const layers = Array.from({ length: 3 }, () => new Uint8Array(count))
    for (let j = 0; j < count; j++) {
      for (let i = 0; i < 3; i++) layers[i][j] = bytes.charCodeAt(j * 3 + i)
    }
    return { count, duration, coverage, layers, native }
  }
  if (native || !Array.isArray(packet.peaks) || !validCount(packet.peaks.length) ||
      packet.peaks.some(v => !Number.isInteger(v) || v < 0 || v > 255)) return null
  return { count: packet.peaks.length, duration, coverage, layers: [packet.peaks], native }
}

function loadAssets(c, id, track) {
  clearAssets(c)
  if (!track) return
  const controller = new AbortController()
  c.controller = controller
  const current = () => !controller.signal.aborted && c.controller === controller
  const prefix = '/api/operator/media/' + id + '/' + encodeURIComponent(track.generation) + '/'
  const requestAsset = kind => fetch(prefix + kind, {
    mode: 'same-origin', credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal: controller.signal,
  })
  if (track.artwork) void requestAsset('artwork').then(async response => {
    if (!response.ok || !['image/jpeg', 'image/png'].includes(response.headers.get('content-type'))) return
    const blob = await response.blob()
    if (!current()) return
    c.art = URL.createObjectURL(blob)
    c.fields.image.onload = () => { if (current()) c.fields.cover.dataset.art = 'true' }
    c.fields.image.src = c.art
  }).catch(() => {})
  if (track.waveform) void requestAsset('waveform').then(async response => {
    if (!response.ok || response.headers.get('content-type')?.split(';')[0] !== 'application/json') return
    const packet = unpackWave(await response.json(), track, id)
    if (!packet || !current()) return
    c.wave = packet
    c.fields.wave.dataset.kind = packet.native ? 'native-overview' : 'legacy'
    c.fields.wave.setAttribute('aria-label', packet.native ? 'Обзор трека с Numark' : 'Анализированная дорожка')
    c.fields.wave.hidden = false
    c.fields['wave-note'].hidden = true
    draw(c)
  }).catch(() => {})
}

function renderDeck(id, deck) {
  const c = card(id)
  const candidate = deck?.track
  const track = typeof candidate?.generation === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(candidate.generation) ? candidate : null
  const fields = c.fields
  c.position = deck?.positionMs ?? null
  text(fields.title, track?.title || (deck ? 'Название недоступно' : 'Нет данных деки'))
  text(fields.artist, [track?.artist, track?.key].filter(Boolean).join(' · '))
  text(fields['art-fallback'], track?.key || 'Нет арт')
  text(fields.play, deck ? (deck.master ? 'MASTER · ' : '') + (deck.playing ? 'Играет' : 'Пауза') : 'н/д')
  fields.play.dataset.on = deck?.playing ? 'true' : 'false'
  text(fields.bpm, Number.isFinite(deck?.bpm) ? deck.bpm.toFixed(1) : 'н/д')
  text(fields.beat, Number.isInteger(deck?.beat) ? String(deck.beat) : 'н/д')
  text(fields.position, positionText(c.position))
  const binding = track ? JSON.stringify([track.generation, track.waveform === true, track.artwork === true, track.durationMs]) : ''
  if (c.binding !== binding) {
    c.binding = binding
    loadAssets(c, id, track)
  }
  draw(c)
}

function render(state) {
  const connected = state?.connected === true
  text(output, connected ? (state.running ? 'DMX: выход активен' : 'DMX: выход остановлен') : 'DMX: состояние неизвестно')
  output.dataset.on = connected && state.running ? 'true' : 'false'
  text(link, connected ? 'Центральный мост на связи' : 'Нет свежих данных от центрального моста')
  const rows = new Map((connected ? state.decks : []).map(d => [d.deck, d]))
  for (const id of new Set([1, 2, ...rows.keys()])) renderDeck(id, rows.get(id))
  for (const [id, c] of cards) {
    if (id <= 2 || rows.has(id)) continue
    clearAssets(c)
    c.resize.disconnect()
    c.element.remove()
    cards.delete(id)
  }
  fixture.render(state)
}

async function poll() {
  if (signedOut) return
  if (!document.hidden) {
    try { render(await request('/api/operator/status')) }
    catch { render(null) }
  }
  setTimeout(poll, 500)
}

request('/api/operator/session').then(s => { csrf = s.csrf; void poll() }).catch(() => render(null))
