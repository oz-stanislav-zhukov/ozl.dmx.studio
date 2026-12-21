import { Refusal } from './validate.js'
import { createHls } from './hls.js'

// The real light of the party on the NY27 3D stage (owner's request
// 2026-12-21): Studio sends the frames its console really sent, while somebody
// watches; they go straight on to the viewers. Memory only, nothing is kept.
// Only one light at a time: the last account that sent frames.
const LIVE = 5000, BEAT = 3000, READERS = 300, BATCH = 40
const BYTES = /^[A-Za-z0-9+/]{1,700}={0,2}$/
// The party's sound (owner's request 2026-12-21): Opus packets from a Studio
// whose sound switch is on, only while somebody listens. Since 2026-12-22 it
// goes out as HLS (hls.js); the light carries the party's time, and the site
// shows it on the sound's clock.
const SOUND = /^[A-Za-z0-9+/]{1,20000}={0,2}$/
// Light is held DELAY so an uneven road does not make it stutter. TICK is how
// often the hold opens.
const DELAY = 3000, TICK = 25

export function createStage(now) {
  const readers = new Set()
  let who = null, at = 0, timer, people = { player: null, light: null }, heard = null, heardAt = 0
  const sounding = () => heardAt > now() - LIVE
  // [due, kind, row, codec, rate], in order of due.
  let held = [], flush
  const hls = createHls(now)
  // Studio's clock against ours, per account: the shortest road seen (it
  // creeps up slowly, so a changed road is followed). A frame or a piece of
  // sound was made at Studio's sent - ago, which is that plus the offset here,
  // the same for light and sound whatever each request took on the way.
  const clocks = new Map()
  function made(account, sent, ago, t) {
    if (!Number.isFinite(sent)) return t - ago // Studio 0.6.98 and older
    const seen = t - sent, last = clocks.get(account)
    const offset = last === undefined || seen < last ? seen : last + (seen - last) * .002
    clocks.set(account, offset)
    return sent + offset - ago
  }
  function hold(due, kind, row, codec, rate) {
    let i = held.length
    while (i > 0 && held[i - 1][0] > due) i--
    held.splice(i, 0, [due, kind, row, codec, rate])
    if (held.length > 4000) held = held.slice(-4000)
    if (!flush) { flush = setInterval(release, TICK); flush.unref?.() }
  }
  function release() {
    const t = now()
    let n = 0
    while (n < held.length && held[n][0] <= t) n++
    if (!n) { if (!held.length) { clearInterval(flush); flush = undefined } return }
    const due = held.slice(0, n)
    held = held.slice(n)
    // The server's time comes first, so a viewer puts light and sound on one clock.
    const clock = 'event: clock\ndata: ' + t + '\n\n'
    for (const reader of readers) if (reader.frames && !reader.res.writableNeedDrain) reader.res.write(clock)
    const light = due.filter(one => one[1] === 'light').map(one => [Math.max(0, Math.round(t - one[0])), one[2]])
    if (light.length) {
      const line = 'event: light\ndata: ' + JSON.stringify(light) + '\n\n'
      for (const reader of readers) if (reader.frames && !reader.res.writableNeedDrain) reader.res.write(line) // a slow viewer skips frames
    }
  }
  const live = () => at > now() - LIVE
  const state = reader => {
    const on = live(), text = JSON.stringify({ live: on, sound: on && sounding(), nick: on ? people.player?.page ?? null : null, ...(on ? people : {}) })
    if (text === reader.live) return false
    reader.live = text
    reader.res.write('event: state\ndata: ' + text + '\n\n')
    return true
  }
  return {
    put(session, { on, frames, sent }, seen = { player: null, light: null }) {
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
        const t = now()
        for (const [ago, bytes] of frames) hold(made(session.account, sent, ago, t) + DELAY, 'light', bytes)
      }
      for (const reader of readers) state(reader)
      // Another Studio that sends too gets told nobody needs it.
      let watching = 0
      for (const reader of readers) if (reader.frames) watching++
      return { watching: who === session.account ? watching : 0 }
    },
    sound(session, { codec, rate, channels, packets, sent }) {
      if (codec !== 'opus' || ![44100, 48000].includes(rate) || channels !== 2 || !Array.isArray(packets) || packets.length > 64) throw new Refusal(400, 'invalid-sound')
      let size = 0
      for (const row of packets) {
        // [sample, bytes, ms ago]
        if (!Array.isArray(row) || row.length !== 3 || !Number.isSafeInteger(row[0]) || row[0] < 0 || typeof row[1] !== 'string' || !SOUND.test(row[1]) ||
            !Number.isFinite(row[2]) || row[2] < 0 || row[2] > 60_000) throw new Refusal(400, 'invalid-sound')
        size += row[1].length
      }
      if (size > 400_000) throw new Refusal(400, 'invalid-sound')
      if (heard !== session.account) hls.reset()
      heard = session.account
      heardAt = now()
      const t = now()
      hls.push(codec, rate, packets.map(([sample, bytes, ago]) => [sample, Buffer.from(bytes, 'base64'), made(session.account, sent, ago, t)]))
      for (const reader of readers) state(reader)
      return { listening: hls.listening() }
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
    // GET /stage/hls/<name>: the playlist, an init or a segment, or null.
    hls(name, who) {
      if (!sounding()) return null
      if (name === 'live.m3u8') { const text = hls.playlist(who); return text && { type: 'application/vnd.apple.mpegurl', body: Buffer.from(text) } }
      let m = /^init-(\d{1,9})\.mp4$/.exec(name)
      if (m) { const body = hls.init(Number(m[1])); return body && { type: 'audio/mp4', body } }
      m = /^(\d{1,12})\.m4s$/.exec(name)
      if (m) { const body = hls.segment(Number(m[1])); return body && { type: 'audio/mp4', body } }
      return null
    },
    // For the home page: only whether the stage is on air.
    state: () => ({ live: live() }),
    forget(account) {
      if (who === account) { who = null; at = 0; people = { player: null, light: null } }
      if (heard === account) { heard = null; heardAt = 0; hls.reset() }
    },
    close() { clearInterval(timer); clearInterval(flush); for (const reader of readers) reader.res.end() },
  }
}
