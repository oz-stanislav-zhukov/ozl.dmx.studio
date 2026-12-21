import * as check from './validate.js'
import { Refusal } from './validate.js'

// What the decks play this second. Memory only: a restart forgets it and
// Studio tells it again. Open pages keep one event stream each.
const FORGET = 45_000, BEAT = 12_000, READERS = 200

export function createLive(now, owner) {
  const rows = new Map(), lights = new Map(), readers = new Set()
  let timer

  const get = account => {
    const row = rows.get(account)
    return !row ? null : row.at > now() - FORGET ? row.live : []
  }
  const lit = account => lights.get(account) > now() - FORGET
  // A page closed by its owner stops at once, not at the next visit.
  function send(reader, text) {
    if (reader.account && owner(reader.handle) !== reader.account) return reader.res.end()
    if (reader.res.writableNeedDrain) return reader.res.destroy()
    reader.res.write(text)
  }
  // For a block with several DJs: false while a page is closed or missing.
  const several = handles => Object.fromEntries(handles.map(handle => {
    const account = owner(handle)
    return [handle, account ? get(account) ?? [] : false]
  }))
  function state(reader) {
    const live = JSON.stringify(reader.handles ? several(reader.handles) : get(reader.account))
    if (live !== reader.sent) { reader.sent = live; send(reader, 'event: live\ndata: ' + live + '\n\n') }
    const light = JSON.stringify(reader.handles ? Object.fromEntries(reader.handles.map(handle => [handle, lit(owner(handle))])) : lit(reader.account))
    if (light !== reader.light) { reader.light = light; send(reader, 'event: light\ndata: ' + light + '\n\n') }
  }
  const each = (account, work) => { for (const reader of readers) if (reader.account === account) work(reader) }
  const tell = account => { for (const reader of readers) if (reader.handles || reader.account === account) state(reader) }

  function join(reader) {
    const { res } = reader
    if (readers.size >= READERS) throw new Refusal(503, 'busy')
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' })
    res.write('retry: 2000\n\n')
    readers.add(reader)
    res.on('close', () => { readers.delete(reader); if (!readers.size) { clearInterval(timer); timer = undefined } })
    state(reader)
    timer ??= setInterval(() => { for (const one of readers) { state(one); send(one, 'event: beat\ndata: {}\n\n') } }, BEAT).unref()
  }

  return {
    get,
    lit,
    // The account marked for the light most recently, if any.
    lighting() {
      let best = null
      for (const [account, at] of lights) if (at > now() - FORGET && (best === null || at > lights.get(best))) best = account
      return best
    },
    // Who runs the light of the party now.
    putLight(session, { on }) {
      if (typeof on !== 'boolean') throw new Refusal(400, 'invalid-live')
      if (on) lights.set(session.account, now())
      else lights.delete(session.account)
      tell(session.account)
      return {}
    },
    put(session, body) {
      if (!Array.isArray(body.live) || body.live.length > 2) throw new Refusal(400, 'invalid-live')
      const live = body.live.map(row => ({ title: check.line(row?.title, 160, 'title'), artist: check.line(row?.artist ?? '', 120, 'artist') }))
      if (live.some(row => !row.title)) throw new Refusal(400, 'invalid-live')
      rows.set(session.account, { live, at: now() })
      tell(session.account)
      return {}
    },
    forget(account) { rows.delete(account); tell(account) },
    // Plays were saved: the page reads its statistics again.
    changed: account => each(account, reader => send(reader, 'event: plays\ndata: {}\n\n')),
    open(handle, res) { join({ handle, account: owner(handle), res }) },
    openSeveral(handles, res) { join({ handles, res }) },
    close() { clearInterval(timer); for (const reader of readers) reader.res.end() },
  }
}
