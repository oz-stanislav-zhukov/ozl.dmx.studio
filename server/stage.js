import { Refusal } from './validate.js'

// The real light of the party on the NY27 3D stage (owner's request
// 2026-12-21): Studio sends the frames its console really sent, while somebody
// watches; they go straight on to the viewers. Memory only, nothing is kept.
// Only one light at a time: the last account that sent frames.
const LIVE = 5000, BEAT = 3000, READERS = 300, BATCH = 40
const BYTES = /^[A-Za-z0-9+/]{1,700}={0,2}$/

export function createStage(now) {
  const readers = new Set()
  let who = null, at = 0, timer, people = { player: null, light: null }
  const live = () => at > now() - LIVE
  const state = reader => {
    const on = live(), text = JSON.stringify({ live: on, nick: on ? people.player?.page ?? null : null, ...(on ? people : {}) })
    if (text === reader.live) return false
    reader.live = text
    reader.res.write('event: state\ndata: ' + text + '\n\n')
    return true
  }
  return {
    put(session, { on, frames }, seen = { player: null, light: null }) {
      if (!Array.isArray(frames) || frames.length > BATCH) throw new Refusal(400, 'invalid-light')
      for (const row of frames) {
        if (!Array.isArray(row) || row.length !== 2 || !Number.isFinite(row[0]) || row[0] < 0 || row[0] > 60_000 || typeof row[1] !== 'string' || !BYTES.test(row[1])) throw new Refusal(400, 'invalid-light')
      }
      if (on === true || frames.length) {
        who = session.account
        at = now()
        people = seen
      }
      if (frames.length && who === session.account) {
        const line = 'event: light\ndata: ' + JSON.stringify(frames.map(([ago, bytes]) => [Math.round(ago), bytes])) + '\n\n'
        for (const reader of readers) if (reader.frames && !reader.res.writableNeedDrain) reader.res.write(line) // a slow viewer skips frames
      }
      for (const reader of readers) state(reader)
      // Another Studio that sends too gets told nobody needs it.
      let watching = 0
      for (const reader of readers) if (reader.frames) watching++
      return { watching: who === session.account ? watching : 0 }
    },
    // frames: false only asks whether the light is on air.
    open(res, frames) {
      if (readers.size >= READERS) throw new Refusal(503, 'busy')
      const reader = { res, live: null, frames }
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' })
      res.write('retry: 2000\n\n')
      readers.add(reader)
      state(reader)
      res.on('close', () => { readers.delete(reader); if (!readers.size) { clearInterval(timer); timer = undefined } })
      timer ??= setInterval(() => { for (const one of readers) if (!state(one) && !one.res.writableNeedDrain) one.res.write('event: beat\ndata: {}\n\n') }, BEAT).unref()
    },
    // For the home page: only whether the stage is on air.
    state: () => ({ live: live() }),
    forget(account) { if (who === account) { who = null; at = 0; people = { player: null, light: null } } },
    close() { clearInterval(timer); for (const reader of readers) reader.res.end() },
  }
}
