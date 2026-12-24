import { createLease } from './lease.js'
import { Refusal } from './validate.js'

// The Engine OS panel of a DJ, passed straight on to whoever watches. Memory
// only: the last frame and the pictures of the tracks loaded right now.
// A short loss of the link or a restart is not silence yet.
const FORGET = 25_000, BEAT = 4000, READERS = 300, FRAME = 8000, HOLD = 9000
const KINDS = ['artwork', 'waveform', 'detail']
const ID = /^[A-Za-z0-9_-]{1,64}$/
const object = value => !!value && typeof value === 'object' && !Array.isArray(value)

export function createPanel(now, owner) {
  // One Studio of an account carries the decks (lease.js).
  const rows = new Map(), readers = new Set(), born = now(), lease = createLease(now, HOLD)
  let timer
  const fresh = account => { const row = rows.get(account); return row && row.at > now() - FORGET ? row : null }
  const watching = account => { let n = 0; for (const reader of readers) if (reader.account === account) n++; return n }

  function wanted(frame) {
    const decks = frame.deckPresentationV1?.decks
    if (!Array.isArray(decks) || decks.length > 2) throw new Refusal(400, 'invalid-panel')
    return decks.flatMap(track => {
      if (!object(track) || track.deck !== 1 && track.deck !== 2 || !ID.test(track.generation)) throw new Refusal(400, 'invalid-panel')
      const base = track.deck + '/' + track.generation + '/'
      return [track.waveform === true && 'waveform', track.artwork === true && 'artwork', frame.progress?.[track.deck]?.phase === 'ready' && 'detail']
        .filter(Boolean).map(kind => base + kind)
    })
  }
  function send(reader) {
    const { res } = reader
    // A page closed by its owner stops at once.
    if (owner(reader.handle) !== reader.account) return res.end()
    if (res.writableNeedDrain) return // a slow viewer skips frames instead of lagging
    const row = fresh(reader.account)
    if (!row) { res.write(reader.empty || now() - born < FORGET ? 'event: beat\ndata: {}\n\n' : 'event: panel\ndata: null\n\n'); reader.empty = now() - born >= FORGET; return }
    reader.empty = false
    res.write('event: panel\ndata: {"held":' + Math.max(0, now() - row.at) + ',"have":' + JSON.stringify([...row.assets.keys()]) + ',"frame":' + row.frame + '}\n\n')
  }
  const tell = account => { for (const reader of readers) if (reader.account === account) send(reader) }

  return {
    put(session, { frame }) {
      const text = object(frame) && JSON.stringify(frame)
      if (!text || text.length > FRAME) throw new Refusal(400, 'invalid-panel')
      const want = wanted(frame)
      if (!lease.take(session.account, session)) return { watching: 0, need: [] }
      const assets = new Map(), last = rows.get(session.account)
      for (const key of want) if (last?.assets.has(key)) assets.set(key, last.assets.get(key))
      for (const [account, row] of rows) if (row.at <= now() - FORGET) rows.delete(account)
      rows.set(session.account, { frame: text, want, assets, at: now(), since: last && last.at > now() - FORGET ? last.since : now() })
      tell(session.account)
      const count = watching(session.account)
      return { watching: count, need: count ? want.filter(key => !assets.has(key)) : [] }
    },
    asset(session, { deck, generation, kind, data }) {
      const row = rows.get(session.account), key = deck + '/' + generation + '/' + kind
      if (!KINDS.includes(kind) || !object(data)) throw new Refusal(400, 'invalid-panel')
      // The deck moved on while this was on its way.
      if (!row?.want.includes(key) || !lease.holds(session.account, session)) return {}
      if (kind === 'artwork' && !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(data.src)) throw new Refusal(400, 'invalid-panel')
      row.assets.set(key, data)
      tell(session.account)
      return {}
    },
    read(handle, key) {
      const data = fresh(owner(handle))?.assets.get(key)
      if (!data) throw new Refusal(404, 'not-found')
      return data
    },
    // Whose decks are on the way now: this account's, else the first that came.
    sending(account) {
      if (fresh(account)) return account
      let best = null
      for (const [id, row] of rows) if (row.at > now() - FORGET && (!best || row.since < rows.get(best).since)) best = id
      return best
    },
    forget(account) { rows.delete(account); lease.drop(account); tell(account) },
    open(handle, res) {
      if (readers.size >= READERS) throw new Refusal(503, 'busy')
      const reader = { handle, account: owner(handle), res }
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' })
      res.write('retry: 2000\n\n')
      readers.add(reader)
      res.on('close', () => { readers.delete(reader); if (!readers.size) { clearInterval(timer); timer = undefined } })
      send(reader)
      timer ??= setInterval(() => { for (const one of readers) {
        if (!fresh(one.account)) send(one)
        else if (!one.res.writableNeedDrain) one.res.write('event: beat\ndata: {}\n\n')
      } }, BEAT).unref()
    },
    close() { clearInterval(timer); for (const reader of readers) reader.res.end() },
  }
}
