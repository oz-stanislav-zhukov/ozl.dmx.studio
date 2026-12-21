'use strict'

// The Engine OS panel on the DJ page: this computer sends what the decks show,
// the server hands it to the viewers and keeps nothing. Reading only. While
// nobody watches, a rare reading is enough.
const media = '/api/engine-media/'
const watched = 450, idle = 3000, slowest = 4000
const generation = /^[A-Za-z0-9_-]{1,64}$/
const deckFields = ['deck', 'source', 'sourceId', 'master', 'lead', 'cue', 'playing', 'bpm', 'currentBpm', 'pitch',
  'positionMs', 'positionValid', 'beat', 'at', 'stale', 'observedAgeMs']
const trackFields = ['deck', 'sourceId', 'generation', 'ageMs', 'title', 'artist', 'key', 'deckColor', 'durationMs', 'artwork', 'waveform', 'service']
const pick = (row, fields) => Object.fromEntries(fields.filter(key => ['string', 'number', 'boolean'].includes(typeof row[key])).map(key => [key, row[key]]))
const own = row => row && (row.deck === 1 || row.deck === 2) && row.sourceId === 'local:' + row.deck

// An untagged track may carry its whole path; only the file name is public.
function publicText(value, max) {
  if (typeof value !== 'string') return undefined
  const text = value.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '').trim()
  const path = /^(?:[a-z]:[\\/]|[\\/]|\.\.?[\\/]|[a-z]+:\/\/)|\\/i.test(text) || /[\\/].*\.(?:mp3|wav|flac|m4a|aac|ogg|aiff?|mp4)$/i.test(text)
  return (path ? text.split(/[\\/]/).at(-1) : text).slice(0, max)
}

// Hot cues and loops of a track, and its stems: positions, numbers and colours only.
const colour = value => typeof value === 'string' && /^#[0-9A-Fa-f]{6}$/.test(value) ? value : undefined
const time = value => Number.isFinite(value) && value >= 0 && value <= 86_400_000 ? Math.round(value) : null
function marks(list) {
  if (!Array.isArray(list)) return undefined
  return list.slice(0, 17).flatMap(row => {
    const ms = time(row?.ms), end = time(row?.endMs ?? row?.ms)
    if (!['cue', 'saved', 'active'].includes(row?.kind) || !Number.isInteger(row.slot) || row.slot < 0 || row.slot > 8 || ms === null || end === null) return []
    return [{ kind: row.kind, slot: row.slot, ms, ...(end !== ms ? { endMs: end } : {}), ...(colour(row.color) ? { color: row.color } : {}) }]
  })
}
function stems(value) {
  if (typeof value?.available !== 'boolean') return undefined
  const channels = Array.isArray(value.channels) ? value.channels.slice(0, 4).map(row => ({
    on: typeof row?.on === 'boolean' ? row.on : null, ...(colour(row?.color) ? { color: row.color } : {}) })) : []
  return { available: value.available, channels }
}

// Only what the panel draws. No addresses, other devices or DMX data.
function panelFrame(status, ageMs = 0) {
  const decks = Array.isArray(status?.decks) ? status.decks.filter(own).slice(0, 4).map(row => pick(row, deckFields)) : []
  const wire = status?.deckPresentationV1
  const tracks = Array.isArray(wire?.decks) ? wire.decks.filter(row => own(row) && generation.test(row.generation)).slice(0, 2)
    .map(row => ({ ...pick(row, trackFields), title: publicText(row.title, 200), artist: publicText(row.artist, 160),
      marks: marks(row.marks), stems: stems(row.stems) })) : []
  const mixer = status?.engine?.deckMixer
  // The pad banks as the console shows them: mode, half, label, colour, lit.
  const padBank = bank => bank && typeof bank.mode === 'string' && /^[A-Z_]{1,16}$/.test(bank.mode) && Array.isArray(bank.cells) && bank.cells.length === 4
    ? { mode: bank.mode, offset: bank.offset === 4 ? 4 : 0, cells: bank.cells.map(cell => ({ label: typeof cell?.label === 'string' ? cell.label.slice(0, 16) : '',
      color: typeof cell?.color === 'string' && /^#[0-9a-f]{6}$/i.test(cell.color) ? cell.color : '', active: cell?.active === true })) } : null
  return {
    ageMs, decks, decksAgeMs: status?.decksAgeMs, deckError: status?.deckError ? 'error' : '', capabilities: { deckTelemetry: 1 },
    deckPresentationV1: { decks: tracks },
    ...(mixer ? { engine: { deckMixer: { ...pick(mixer, ['source', 'ageMs', 'ch1', 'ch2', 'crossfader', 'crossfaderEnabled']),
      ...(mixer.lights ? { lights: pick(mixer.lights, ['slip1', 'slip2', 'warningSeconds']) } : {}),
      ...(Array.isArray(mixer.pads) && mixer.pads.length === 2 ? { pads: mixer.pads.map(padBank) } : {}) } } } : {}),
  }
}

function createPanelShare({ origin, account, shrink, request = fetch }) {
  const progress = new Map() // deck/generation -> { phase, percent }
  const onConsole = new Set() // waves the console computed by itself
  const covered = new Map() // what the histories on the site already know
  let timer, stopped = false, failed = 0, watching = 0, sending
  let trip = 0 // how long a frame takes to the site and back, smoothed
  const get = async (path, ms = 4500) => {
    const reply = await request(origin + path, { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(ms) })
    if (!reply.ok) throw Error('HTTP ' + reply.status)
    return reply
  }

  // Asking also starts the download and analysis on this computer.
  async function analysis(tracks) {
    const ids = new Set(tracks.map(row => row.deck + '/' + row.generation))
    for (const id of progress.keys()) if (!ids.has(id)) progress.delete(id)
    for (const id of onConsole) if (!ids.has(id)) onConsole.delete(id)
    await Promise.all(tracks.filter(row => row.waveform).map(async row => {
      const id = row.deck + '/' + row.generation
      if (progress.get(id)?.phase === 'ready') return
      // The console analyses the track itself; an older one lets this computer do it.
      const reply = await request(origin + media + id + '/console', { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(4500) }).catch(() => null)
      if (reply?.status === 200) { await reply.body?.cancel(); onConsole.add(id); progress.set(id, { phase: 'ready', percent: 100 }); return }
      if (reply?.status === 202) { progress.set(id, { phase: 'analyze', percent: Math.round((await reply.json().catch(() => ({}))).percent) || 0 }); return }
      if (reply?.status !== 404 && reply?.status !== 422) return
      try {
        const { phase, percent } = await (await get(media + id + '/progress', 2500)).json()
        if (['queued', 'download', 'analyze', 'failed', 'ready'].includes(phase)) progress.set(id, { phase, percent: Math.round(percent) || 0 })
      } catch { /* the last reading stays */ }
    }))
  }
  // The account server takes 700 KB a request: a one-hour mix (1.4 MB) is
  // thinned to at most 150000 bins, keeping the loudest of each group.
  function fitWave(wave) {
    const most = 150000, bins = typeof wave?.bands === 'string' ? Math.floor(wave.bands.length * 3 / 4 / 3) : 0
    if (wave?.encoding !== 'uint8' || bins <= most || !(wave.binsPerSecond > 0)) return wave
    const k = Math.ceil(bins / most), src = Buffer.from(wave.bands, 'base64'), n = Math.ceil(bins / k), out = Buffer.alloc(n * 3)
    for (let i = 0; i < bins; i++) for (let c = 0; c < 3; c++) {
      const j = Math.floor(i / k) * 3 + c
      if (src[i * 3 + c] > out[j]) out[j] = src[i * 3 + c]
    }
    return { ...wave, binsPerSecond: wave.binsPerSecond / k, bands: out.toString('base64') }
  }
  async function deliver(login, id) {
    const [deck, gen, kind] = id.split('/')
    const reply = await get(media + (kind === 'detail' && onConsole.has(deck + '/' + gen) ? deck + '/' + gen + '/console' : id), 20_000)
    let data
    if (kind === 'artwork') {
      const image = shrink(Buffer.from(await reply.arrayBuffer()))
      if (!image) return
      data = { src: 'data:image/jpeg;base64,' + image.toString('base64') }
    } else data = fitWave(await reply.json())
    await account.sendPanel(login, { deck: Number(deck), generation: gen, kind, data }, true)
  }
  // The site's histories show the cover and the key of a played track.
  async function cover(login, row) {
    const body = { title: row.title, artist: row.artist || '', key: row.key || '' }
    const answer = await account.sendCover(login, body)
    if (!answer?.need || row.artwork !== true) return
    const image = shrink(Buffer.from(await (await get(media + row.deck + '/' + row.generation + '/artwork', 20_000)).arrayBuffer()))
    if (image) await account.sendCover(login, { ...body, src: 'data:image/jpeg;base64,' + image.toString('base64') })
  }
  function covers(login, frame) {
    const playing = new Set(frame.decks.filter(row => row.playing === true).map(row => row.deck))
    for (const row of frame.deckPresentationV1.decks) {
      const id = JSON.stringify([row.title, row.artist, row.key, row.artwork === true])
      if (sending || !row.title || !playing.has(row.deck) || (covered.get(id) ?? 0) > Date.now()) continue
      covered.set(id, Infinity)
      if (covered.size > 500) covered.delete(covered.keys().next().value)
      sending = cover(login, row).catch(() => { covered.set(id, Date.now() + 30_000) }).finally(() => { sending = undefined })
    }
  }
  async function step() {
    const login = await account.recording()
    if (!login) { watching = 0; return }
    const reply = await get('/api/status/recent')
    const frame = panelFrame(await reply.json(), Number(reply.headers.get('x-age-ms')) || 0)
    const tracks = frame.deckPresentationV1.decks, read = Date.now()
    if (watching) {
      await analysis(tracks)
      frame.ageMs += Date.now() - read
      frame.progress = Object.fromEntries(tracks.flatMap(row => {
        const value = progress.get(row.deck + '/' + row.generation)
        return value ? [[row.deck, value]] : []
      }))
    }
    // Half the way to the site is already gone when a viewer gets the frame.
    frame.ageMs += Math.min(1000, Math.round(trip / 2))
    const sent = Date.now()
    const answer = await account.sendPanel(login, { frame })
    const took = Date.now() - sent
    trip = trip ? trip * .7 + took * .3 : took
    watching = answer?.watching || 0
    const id = answer?.need?.find(one => /^[12]\/[A-Za-z0-9_-]{1,64}\/(?:artwork|waveform|detail)$/.test(one))
    if (!id && account.sendCover) covers(login, frame)
    if (id && !sending) sending = deliver(login, id).catch(() => new Promise(done => setTimeout(done, 2000))).finally(() => { sending = undefined })
  }
  const run = () => step().then(() => { failed = 0 }, () => { failed++ })
  function loop() {
    if (stopped) return
    void run().finally(() => {
      if (!stopped) timer = setTimeout(loop, failed ? Math.min(slowest, 500 * 2 ** failed) : watching ? watched : idle)
    })
  }
  return { start: loop, run, close() { stopped = true; clearTimeout(timer) } }
}

module.exports = { createPanelShare, panelFrame }
