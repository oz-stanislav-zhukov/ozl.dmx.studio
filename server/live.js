import * as check from './validate.js'
import { Refusal } from './validate.js'

// What the decks play this second. Memory only: a restart forgets it and
// Studio tells it again. Open pages keep one event stream each.
const FORGET = 45_000, BEAT = 12_000, READERS = 200

export function createLive(now, owner) {
  const rows = new Map(), readers = new Set()
  let timer

  const get = account => {
    const row = rows.get(account)
    return !row ? null : row.at > now() - FORGET ? row.live : []
  }
  // A page closed by its owner stops at once, not at the next visit.
  function send(reader, text) {
    if (owner(reader.handle) !== reader.account) return reader.res.end()
    if (reader.res.writableNeedDrain) return reader.res.destroy()
    reader.res.write(text)
  }
  function state(reader) {
    const live = JSON.stringify(get(reader.account))
    if (live !== reader.sent) { reader.sent = live; send(reader, 'event: live\ndata: ' + live + '\n\n') }
  }
  const each = (account, work) => { for (const reader of readers) if (reader.account === account) work(reader) }

  return {
    get,
    put(session, body) {
      if (!Array.isArray(body.live) || body.live.length > 2) throw new Refusal(400, 'invalid-live')
      const live = body.live.map(row => ({ title: check.line(row?.title, 160, 'title'), artist: check.line(row?.artist ?? '', 120, 'artist') }))
      if (live.some(row => !row.title)) throw new Refusal(400, 'invalid-live')
      rows.set(session.account, { live, at: now() })
      each(session.account, state)
      return {}
    },
    forget(account) { rows.delete(account); each(account, state) },
    // Plays were saved: the page reads its statistics again.
    changed: account => each(account, reader => send(reader, 'event: plays\ndata: {}\n\n')),
    open(handle, res) {
      const account = owner(handle)
      if (readers.size >= READERS) throw new Refusal(503, 'busy')
      const reader = { handle, account, res }
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' })
      res.write('retry: 2000\n\n')
      readers.add(reader)
      res.on('close', () => { readers.delete(reader); if (!readers.size) { clearInterval(timer); timer = undefined } })
      state(reader)
      timer ??= setInterval(() => { for (const one of readers) { state(one); send(one, ': beat\n\n') } }, BEAT).unref()
    },
    close() { clearInterval(timer); for (const reader of readers) reader.res.end() },
  }
}
