import { Refusal } from './validate.js'

// The real light of the party on the NY27 3D stage (owner's request
// 2026-12-21): Studio sends the frames its console really sent, while somebody
// watches; they go straight on to the viewers. Memory only, nothing is kept.
// Only one light at a time: the last account that sent frames.
const LIVE = 5000, BEAT = 3000, READERS = 300, BATCH = 40
const BYTES = /^[A-Za-z0-9+/]{1,700}={0,2}$/
// The party's sound (owner's request 2026-12-21): Opus packets or plain 16-bit
// stereo, from a Studio whose sound switch is on, only while somebody listens.
const SOUND = /^[A-Za-z0-9+/]{1,140000}={0,2}$/, CODECS = new Set(['opus', 'pcm'])
// Light and sound come by different roads; both are held here until the same
// moment of the party plus DELAY, so they leave together and a viewer gets
// them in step (owner's request 2026-12-21). TICK is how often the hold opens.
const DELAY = 3000, TICK = 25

export function createStage(now) {
  const readers = new Set()
  let who = null, at = 0, timer, people = { player: null, light: null }, heard = null, heardAt = 0
  const sounding = () => heardAt > now() - LIVE
  // [due, kind, row, codec, rate], in order of due.
  let held = [], flush, soundDue = 0, soundSample = -1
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
    for (const reader of readers) if ((reader.frames || reader.sound) && !reader.res.writableNeedDrain) reader.res.write(clock)
    const light = due.filter(one => one[1] === 'light').map(one => [Math.max(0, Math.round(t - one[0])), one[2]])
    if (light.length) {
      const line = 'event: light\ndata: ' + JSON.stringify(light) + '\n\n'
      for (const reader of readers) if (reader.frames && !reader.res.writableNeedDrain) reader.res.write(line) // a slow viewer skips frames
    }
    const sound = due.filter(one => one[1] === 'sound')
    for (let i = 0; i < sound.length;) {
      const [, , , codec, rate] = sound[i]
      let j = i
      while (j < sound.length && sound[j][3] === codec && sound[j][4] === rate) j++
      const line = 'event: sound\ndata: ' + JSON.stringify({ codec, rate, packets: sound.slice(i, j).map(one => [...one[2], Math.max(0, Math.round(t - one[0]))]) }) + '\n\n'
      for (const reader of readers) if (reader.sound && !reader.res.writableNeedDrain) reader.res.write(line)
      i = j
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
        const t = now()
        for (const [ago, bytes] of frames) hold(t - ago + DELAY, 'light', bytes)
      }
      for (const reader of readers) state(reader)
      // Another Studio that sends too gets told nobody needs it.
      let watching = 0
      for (const reader of readers) if (reader.frames) watching++
      return { watching: who === session.account ? watching : 0 }
    },
    sound(session, { codec, rate, channels, packets }) {
      if (!CODECS.has(codec) || ![44100, 48000].includes(rate) || channels !== 2 || !Array.isArray(packets) || packets.length > 64) throw new Refusal(400, 'invalid-sound')
      let size = 0
      for (const row of packets) {
        // [sample, bytes, ms ago]; Studio 0.6.95 and older send no age.
        if (!Array.isArray(row) || (row.length !== 2 && row.length !== 3) || !Number.isSafeInteger(row[0]) || row[0] < 0 || typeof row[1] !== 'string' || !SOUND.test(row[1]) ||
            (row.length === 3 && (!Number.isFinite(row[2]) || row[2] < 0 || row[2] > 60_000))) throw new Refusal(400, 'invalid-sound')
        size += row[1].length
      }
      if (size > 400_000) throw new Refusal(400, 'invalid-sound')
      heard = session.account
      heardAt = now()
      if (packets.length) {
        const t = now()
        for (const [sample, bytes, ago = 0] of packets) {
          // Ages jitter a little; sound must still leave in sample order, or
          // the listener's Opus decoder stutters. A smaller sample: a new run.
          let due = t - ago + DELAY
          if (sample > soundSample) due = Math.max(due, soundDue)
          soundDue = due; soundSample = sample
          hold(due, 'sound', [sample, bytes], codec, rate)
        }
      }
      for (const reader of readers) state(reader)
      let listening = 0
      for (const reader of readers) if (reader.sound) listening++
      return { listening }
    },
    // frames: false only asks whether the light is on air.
    open(res, frames, sound = false) {
      if (readers.size >= READERS) throw new Refusal(503, 'busy')
      const reader = { res, live: null, frames, sound }
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' })
      res.write('retry: 2000\n\n')
      readers.add(reader)
      state(reader)
      res.on('close', () => { readers.delete(reader); if (!readers.size) { clearInterval(timer); timer = undefined } })
      timer ??= setInterval(() => { for (const one of readers) if (!state(one) && !one.res.writableNeedDrain) one.res.write('event: beat\ndata: {}\n\n') }, BEAT).unref()
    },
    // For the home page: only whether the stage is on air.
    state: () => ({ live: live() }),
    forget(account) {
      if (who === account) { who = null; at = 0; people = { player: null, light: null } }
      if (heard === account) { heard = null; heardAt = 0 }
    },
    close() { clearInterval(timer); clearInterval(flush); for (const reader of readers) reader.res.end() },
  }
}
