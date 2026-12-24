'use strict'

const fs = require('node:fs/promises')
const path = require('node:path')

const channel = 'ozl.studio.plays/v1 '
const every = 15_000, batch = 40, kept = 3000

// Private pipe to the bridge the app itself started. One question at a time.
function createPlaysRPC(input, lines) {
  let pending, serial = 0, ended = false, queue = Promise.resolve()
  const finish = value => {
    if (!pending) return
    clearTimeout(pending.timer)
    pending.resolve(value)
    pending = undefined
  }
  const onLine = line => {
    if (!pending || typeof line !== 'string' || !line.startsWith(channel) || line.length > 200_000) return
    try {
      const reply = JSON.parse(line.slice(channel.length))
      if (reply.id === pending.id && (Array.isArray(reply.live) || Number.isSafeInteger(reply.cursor) && Array.isArray(reply.plays))) finish(reply)
    } catch {}
  }
  const ask = body => ended ? null : new Promise(resolve => {
    const id = ++serial
    pending = { id, resolve, timer: setTimeout(() => finish(null), 3000) }
    try { input.write(channel + JSON.stringify({ id, ...body }) + '\n', error => { if (error && pending?.id === id) finish(null) }) } catch { finish(null) }
  })
  const line = body => queue = queue.then(() => ask(body))
  lines.on('line', onLine)
  return {
    // null: no answer, ask again later.
    read: (on, after) => line({ on, after }),
    live: () => line({ on: true, live: true }),
    close() { ended = true; lines.removeListener('line', onLine); finish(null) },
  }
}

// Rows wait on disk under the account that played them, so a night without
// internet is delivered later and never goes to someone else's account.
function createPlayDelivery({ profile, rpc, account }) {
  const file = path.join(profile, 'studio-account-plays.json')
  let waiting, cursor = 0, timer, stopped = false, running, player = null

  async function load() {
    if (waiting) return
    try {
      const value = JSON.parse(await fs.readFile(file, 'utf8'))
      waiting = new Map(Object.entries(value).filter(([, rows]) => Array.isArray(rows)))
    } catch { waiting = new Map() }
  }
  async function save() {
    const rows = [...waiting].filter(([, list]) => list.length)
    if (!rows.length) return fs.rm(file, { force: true })
    await fs.writeFile(file + '.tmp', JSON.stringify(Object.fromEntries(rows)), { mode: 0o600 })
    await fs.rename(file + '.tmp', file)
  }
  async function step() {
    await load()
    // With the cloud switch off the history still gathers on this computer; it
    // leaves only once the switch is on (owner's request 2026-12-24).
    const { login, on } = await account.playing()
    // Someone else took over: what was played so far stays with the one who
    // played it, and the bridge starts a new set for the next one.
    if (login && player && login !== player) {
      if (!await collect(player, on, true)) return
      if (!await rpc.read(false, cursor)) return
    }
    player = login
    if (login) await collect(login, on)
    else await rpc.read(false, cursor)
    if (on) for (const who of [...waiting.keys()]) await deliver(who).catch(() => {})
  }
  async function collect(login, on, last = false) {
    const reply = await rpc.read(true, cursor)
    if (!reply) return false
    if (reply.plays.length) {
      const fresh = new Map((waiting.get(login) ?? []).map(row => [row.id, row]))
      // quiet: another Studio may have told it meanwhile, the server checks.
      for (const row of reply.plays) fresh.set(row.id, { ...row, ...(last && { closed: true }), ...(!on && { quiet: true }) })
      waiting.set(login, [...fresh.values()].slice(-kept))
      await save()
    }
    cursor = reply.cursor
    return true
  }
  // An account that is not on this computer now keeps its rows on disk.
  async function deliver(login) {
    for (let rows = waiting.get(login); rows.length;) {
      await account.sendPlays(login, rows.slice(0, batch))
      rows = rows.slice(batch)
      waiting.set(login, rows)
      await save()
    }
  }
  // No link to the server: the rows stay and the next step tries again.
  const run = () => running ??= step().catch(() => {}).finally(() => { running = undefined })
  function loop() {
    if (stopped) return
    void run().finally(() => { if (!stopped) timer = setTimeout(loop, every) })
  }
  return { start: loop, run, close() { stopped = true; clearTimeout(timer) } }
}

// What plays right now goes out the moment it changes. While something plays it
// is repeated, so the page forgets a computer that went away. A lost link is
// tried again by itself, sooner first, then every 15 seconds.
function createLiveShare({ rpc, account, poll = 700, repeat = 20_000, slowest = 15_000 }) {
  let told = '[]', at = 0, failed = 0, timer, stopped = false, player = null
  async function step() {
    const login = await account.recording()
    if (login !== player) {
      // The previous player's page falls silent; it also forgets by itself.
      if (player && told !== '[]') await account.sendLive(player, []).catch(() => {})
      player = login
      told = '[]'
    }
    const reply = login && await rpc.live()
    if (!reply?.live) return
    const text = JSON.stringify(reply.live)
    if (text === told && (text === '[]' || Date.now() - at < repeat)) return
    told = undefined // until the server confirms it
    await account.sendLive(login, reply.live)
    told = text
    at = Date.now()
  }
  const run = () => step().then(() => { failed = 0 }, () => { failed++ })
  function loop() {
    if (stopped) return
    void run().finally(() => { if (!stopped) timer = setTimeout(loop, failed ? Math.min(slowest, poll * 2 ** failed) : poll) })
  }
  return { start: loop, run, close() { stopped = true; clearTimeout(timer) } }
}

// The marked account runs the light while the DMX output is really on.
function createLightShare({ running, account, poll = 2500, repeat = 20_000, slowest = 15_000 }) {
  let told = null, at = 0, failed = 0, timer, stopped = false // told: whose page says so now
  async function step() {
    const login = await account.lighting()
    const next = login && await running() ? login : null
    if (told && told !== next) {
      // The page also forgets by itself, so an account that left is no trouble.
      await account.sendLight(told, false).catch(error => { if (error.code !== 'signed-out') throw error })
      told = null
    }
    if (!next || told === next && Date.now() - at < repeat) return
    await account.sendLight(next, true)
    told = next
    at = Date.now()
  }
  const run = () => step().then(() => { failed = 0 }, () => { failed++ })
  function loop() {
    if (stopped) return
    void run().finally(() => { if (!stopped) timer = setTimeout(loop, failed ? Math.min(slowest, poll * 2 ** failed) : poll) })
  }
  return { start: loop, run, close() { stopped = true; clearTimeout(timer) } }
}

module.exports = { createPlaysRPC, createPlayDelivery, createLiveShare, createLightShare }
