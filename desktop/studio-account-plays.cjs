'use strict'

const fs = require('node:fs/promises')
const path = require('node:path')

const channel = 'ozl.studio.plays/v1 '
const every = 15_000, batch = 40, kept = 3000

// Private pipe to the bridge the app itself started. One question at a time.
function createPlaysRPC(input, lines) {
  let pending, serial = 0, ended = false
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
      if (reply.id === pending.id && Number.isSafeInteger(reply.cursor) && Array.isArray(reply.plays)) finish(reply)
    } catch {}
  }
  lines.on('line', onLine)
  return {
    // null: no answer, ask again later.
    read(on, after) {
      if (ended || pending) return Promise.resolve(null)
      return new Promise(resolve => {
        const id = ++serial
        pending = { id, resolve, timer: setTimeout(() => finish(null), 3000) }
        try { input.write(channel + JSON.stringify({ id, on, after }) + '\n', error => { if (error && pending?.id === id) finish(null) }) } catch { finish(null) }
      })
    },
    close() { ended = true; lines.removeListener('line', onLine); finish(null) },
  }
}

// Rows wait on disk under the account that played them, so a night without
// internet is delivered later and never goes to someone else's account.
function createPlayDelivery({ profile, rpc, account }) {
  const file = path.join(profile, 'studio-account-plays.json')
  let waiting, cursor = 0, timer, stopped = false, running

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
    const login = await account.recording()
    const reply = await rpc.read(!!login, cursor)
    if (!login) return
    let rows = waiting.get(login) ?? []
    if (reply?.plays.length) {
      const fresh = new Map(rows.map(row => [row.id, row]))
      for (const row of reply.plays) fresh.set(row.id, row)
      rows = [...fresh.values()].slice(-kept)
      waiting.set(login, rows)
      await save()
    }
    if (reply) cursor = reply.cursor
    while (rows.length) {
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

module.exports = { createPlaysRPC, createPlayDelivery }
