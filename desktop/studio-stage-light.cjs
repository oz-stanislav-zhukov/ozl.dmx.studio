'use strict'

// The real light on the NY27 stage (owner's request 2026-12-21): the frames
// the console really sent go to the site while the owner's switch is on and
// somebody watches. Only the values of the fixture channels: no addresses,
// files or settings. Nothing comes back to the light.
const watched = 200, idle = 2000, slowest = 8000, batch = 40

function createStageLight({ origin, account, request = fetch }) {
  let timer, stopped = false, failed = 0, watching = 0, after = 0, beat = 0, last = 0
  async function step() {
    const login = await account.stageLighting()
    if (!login) { watching = 0; return }
    if (!watching && Date.now() - beat < idle) return
    const reply = await request(origin + '/api/light/recent?after=' + after, { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(2000) })
    if (!reply.ok) throw Error('HTTP ' + reply.status)
    const read = (await reply.json()).frames ?? [], now = Date.now()
    if (read.length) { after = read.at(-1).seq; last = read.at(-1).at }
    // "on": the console sends light right now, so the site may offer it.
    const on = now - last < 1500
    const frames = watching ? read.slice(-batch).map(row => [Math.max(0, now - row.at), row.d]) : []
    beat = now
    // sent: this computer's clock, so the site's server times light and sound
    // alike whatever the road took (sound carries it too).
    const answer = await account.sendStageLight(login, { on, frames, sent: Date.now() })
    watching = answer?.watching || 0
  }
  const run = () => step().then(() => { failed = 0 }, () => { failed++ })
  function loop() {
    if (stopped) return
    void run().finally(() => {
      if (!stopped) timer = setTimeout(loop, failed ? Math.min(slowest, 500 * 2 ** failed) : watching ? watched : idle / 4)
    })
  }
  return { start: loop, run, close() { stopped = true; clearTimeout(timer) } }
}

module.exports = { createStageLight }
