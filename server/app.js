import { createServer } from 'node:http'
import { createAccounts } from './accounts.js'
import { createCovers } from './covers.js'
import { openDB } from './db.js'
import { createLimits, remote } from './limits.js'
import { createLive } from './live.js'
import { createPanel } from './panel.js'
import { createParts } from './parts.js'
import { createPeople } from './people.js'
import { createPlays } from './plays.js'
import { createSnapshots } from './snapshots.js'
import { createStage } from './stage.js'
import { Refusal, SNAPSHOT } from './validate.js'

const PREFIX = '/api/studio/v1'
const MINUTE = 60_000, HOUR = 60 * MINUTE

async function readBody(req, max) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')) throw new Refusal(415, 'json-only')
  if (Number(req.headers['content-length']) > max) throw new Refusal(413, 'too-large')
  const parts = []
  let size = 0
  for await (const part of req) {
    if ((size += part.length) > max) throw new Refusal(413, 'too-large')
    parts.push(part)
  }
  let value
  try { value = JSON.parse(Buffer.concat(parts).toString('utf8')) } catch { throw new Refusal(400, 'json-only') }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Refusal(400, 'json-only')
  return value
}

export function createApp({ directory, now = Date.now }) {
  const db = openDB(directory)
  const accounts = createAccounts(db, now), snapshots = createSnapshots(db, now)
  const take = createLimits(now), parts = createParts(now)
  const plays = createPlays(db, now), covers = createCovers(db, now)
  const handle = db.prepare('SELECT id FROM accounts WHERE handle = ?')
  const byName = name => handle.get(name.toLowerCase())?.id
  const pageOf = db.prepare('SELECT nick, name, avatar, handle FROM accounts WHERE id = ?')
  // What an open DJ page shows anyway; a closed page shows nobody.
  const card = id => { const row = id === null ? null : pageOf.get(id); return row?.handle ? { page: row.handle, nick: row.nick, name: row.name, avatar: row.avatar } : null }
  const live = createLive(now, byName), panel = createPanel(now, byName), stage = createStage(now), people = createPeople(db, plays, live)

  // A guess costs the address and the login it is aimed at.
  function guess(req, body) {
    take('ip:' + remote(req), 30, 10 * MINUTE)
    take('login:' + String(body.login).slice(0, 40).toLowerCase(), 15, 10 * MINUTE)
  }
  const open = {
    'POST /salt': (body, req) => { take('salt:' + remote(req), 60, 10 * MINUTE); return accounts.salt(body) },
    'POST /register': (body, req) => { take('reg:' + remote(req), 12, HOUR); return accounts.register(body) },
    'POST /login': (body, req) => { guess(req, body); return accounts.login(body) },
    'POST /recover': (body, req) => { guess(req, body); return accounts.recover(body) },
  }
  const own = {
    'POST /parts': (session, body) => { take('part:' + session.account, 9000, HOUR); return parts.add(session, body) },
    'GET /me': session => ({ ...accounts.me(session), ...snapshots.list(session) }),
    'PATCH /me': (session, body) => {
      const reply = accounts.edit(session, body)
      if (body.record === false) { live.forget(session.account); panel.forget(session.account); stage.forget(session.account) }
      return reply
    },
    'POST /password': (session, body) => { take('pw:' + session.account, 10, 10 * MINUTE); return accounts.password(session, body) },
    'POST /logout': session => accounts.drop(session, session.device),
    'POST /plays': (session, body) => { take('play:' + session.device, 900, HOUR); const reply = plays.add(session, body); live.changed(session.account); return reply },
    'POST /live': (session, body) => {
      take('live:' + session.device, 3600, HOUR)
      if (!accounts.me(session).profile.record) throw new Refusal(409, 'recording-off')
      return live.put(session, body)
    },
    'POST /light': (session, body) => { take('light:' + session.device, 1800, HOUR); return live.putLight(session, body) },
    'POST /panel': (session, body) => {
      take('panel:' + session.device, 12_000, HOUR)
      if (!accounts.me(session).profile.record) throw new Refusal(409, 'recording-off')
      return panel.put(session, body)
    },
    'POST /stage/light': (session, body) => {
      take('stage:' + session.device, 20_000, HOUR)
      if (!accounts.me(session).profile.record) throw new Refusal(409, 'recording-off')
      // The decks shown with the light: of the player on that Studio (it may
      // be another account than the light's), only while their page is open.
      return stage.put(session, body, { player: card(panel.sending(session.account)), light: card(live.lighting() ?? session.account) })
    },
    'POST /stage/sound': (session, body) => {
      take('sound:' + session.device, 40_000, HOUR)
      if (!accounts.me(session).profile.record) throw new Refusal(409, 'recording-off')
      return stage.sound(session, body, { player: card(panel.sending(session.account)), light: null })
    },
    'POST /panel/asset': (session, body) => { take('asset:' + session.device, 600, HOUR); return panel.asset(session, body) },
    'POST /covers': (session, body) => {
      take('cover:' + session.device, 900, HOUR)
      if (!accounts.me(session).profile.record) throw new Refusal(409, 'recording-off')
      return covers.put(body)
    },
    'GET /plays': (session, before) => plays.list(session.account, before),
    'GET /activity': session => ({ stats: plays.stats(session.account), ...plays.list(session.account) }),
    'POST /snapshots': (session, body) => { take('put:' + session.account, 60, HOUR); return snapshots.put(session, body) },
  }

  async function answer(req, res) {
    const [path, query = ''] = (req.url ?? '').split('?'), before = new URLSearchParams(query).get('before') ?? undefined
    if (!path.startsWith(PREFIX + '/')) throw new Refusal(404, 'not-found')
    const route = path.slice(PREFIX.length), key = req.method + ' ' + route
    if (key === 'GET /health') return { status: 'ok' }
    if (Object.hasOwn(open, key)) return open[key](await readBody(req, 8192), req)
    if (key === 'GET /live') {
      take('people:' + remote(req), 240, MINUTE)
      const who = (new URLSearchParams(query).get('who') ?? '').toLowerCase().split(',')
      if (who.length > 8 || who.some(name => !/^[a-z0-9_.-]{2,32}$/.test(name))) throw new Refusal(400, 'invalid-handle')
      return void live.openSeveral(who, res)
    }
    if (key === 'GET /stage/state') {
      take('stage-view:' + remote(req), 120, MINUTE)
      return stage.state()
    }
    if (key === 'GET /stage/light') {
      take('stage-view:' + remote(req), 120, MINUTE)
      const ask = new URLSearchParams(query)
      return void stage.open(res, ask.get('frames') === '1')
    }
    const hlsName = req.method === 'GET' && /^\/stage\/hls\/([a-z0-9.-]{1,24})$/.exec(route)?.[1]
    if (hlsName) {
      take('stage-sound:' + remote(req), 600, MINUTE)
      const file = stage.hls(hlsName, remote(req))
      if (!file) throw new Refusal(404, 'not-found')
      res.writeHead(200, { 'Content-Type': file.type, 'Content-Length': file.body.length, 'Cache-Control': hlsName.endsWith('.m3u8') ? 'no-store' : 'public, max-age=60' })
      return void res.end(file.body)
    }
    if (key === 'GET /covers') {
      take('covers:' + remote(req), 240, MINUTE)
      return covers.list((new URLSearchParams(query).get('ids') ?? '').split(','))
    }
    const cover = /^\/covers\/([0-9a-f]{24})\.jpg$/.exec(route)
    if (cover && req.method === 'GET') {
      take('cover-image:' + remote(req), 1200, MINUTE)
      const data = covers.image(cover[1])
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': data.length, 'Cache-Control': 'public, max-age=604800, immutable', 'X-Content-Type-Options': 'nosniff' })
      return void res.end(data)
    }
    const page = /^\/people\/([a-z0-9_.-]{2,32})(\/plays|\/live|\/panel(?:\/([12]\/[A-Za-z0-9_-]{1,64}\/(?:artwork|waveform|detail)))?)?$/i.exec(route)
    if (page && req.method === 'GET') {
      take('people:' + remote(req), 240, MINUTE)
      if (page[2] === '/live') { people.profile(page[1]); return void live.open(page[1], res) }
      if (page[3]) { people.exists(page[1]); return panel.read(page[1], page[3]) }
      if (page[2] === '/panel') { people.exists(page[1]); return void panel.open(page[1], res) }
      return page[2] ? people.plays(page[1], before) : people.profile(page[1])
    }
    const session = accounts.session(/^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization ?? '')?.[1])
    const item = /^\/(snapshots|devices)\/([0-9a-f-]{36})$/.exec(route)
    if (item && req.method === 'GET' && item[1] === 'snapshots') return snapshots.get(session, item[2])
    if (item && req.method === 'DELETE' && item[1] === 'devices') return accounts.drop(session, item[2])
    if (!Object.hasOwn(own, key)) throw new Refusal(404, 'not-found')
    if (req.method === 'GET') return own[key](session, before)
    const body = await readBody(req, SNAPSHOT + 1024)
    return own[key](session, key !== 'POST /parts' && body.parts !== undefined ? parts.join(session, body.parts) : body)
  }

  const server = createServer({ requestTimeout: 60_000, headersTimeout: 5000, keepAliveTimeout: 3500 }, async (req, res) => {
    let status = 200, value
    try {
      value = await answer(req, res)
      if (res.headersSent) return
    } catch (error) {
      const known = error instanceof Refusal
      if (!known) console.error('request failed:', error.code ?? error.name)
      status = known ? error.status : 500
      value = { error: known ? error.code : 'server', ...(known ? error.extra : {}) }
    }
    if (res.destroyed) return
    const text = Buffer.from(JSON.stringify(value))
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': text.length,
      'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...(status >= 400 ? { Connection: 'close' } : {}) })
    res.end(text)
  })
  return { server, db, close: () => new Promise(done => { live.close(); panel.close(); stage.close(); server.close(() => { db.close(); done() }) }) }
}
