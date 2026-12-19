import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createApp } from '../app.js'
import { addInvite } from '../invite.js'

const key = size => randomBytes(size).toString('base64url')
const MINUTE = 60_000, DAY = 1440 * MINUTE

test('plays become statistics and an open page shows them without private data', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'ozl-plays-'))
  let time = Date.UTC(2026, 11, 20, 12)
  const app = createApp({ directory, now: () => time })
  await new Promise(done => app.server.listen(0, '127.0.0.1', done))
  t.after(async () => { await app.close(); rmSync(directory, { recursive: true, force: true }) })
  const base = `http://127.0.0.1:${app.server.address().port}/api/studio/v1`
  const call = async (method, path, body, token) => {
    const response = await fetch(base + path, { method, body: body && JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) } })
    return { status: response.status, body: await response.json() }
  }
  const join2 = async login => (await call('POST', '/register', { login, invite: addInvite(app.db), device: 'PC', salt: key(16), auth: key(32),
    wrapped: key(60), recoveryAuth: key(32), recoveryWrapped: key(60) })).body.token
  const oz = await join2('secret-login'), friend = await join2('friend')
  const play = (title, startedAt, minutes, set, extra) => ({ id: randomUUID(), set, title, artist: 'A', startedAt, endedAt: startedAt + minutes * MINUTE,
    playedMs: minutes * MINUTE, setMs: minutes * MINUTE, offset: 300, closed: true, ...extra })
  const yesterday = time - DAY, a = randomUUID(), b = randomUUID(), c = randomUUID()
  const growing = play('One', time - 5 * MINUTE, 4, c, { closed: false })
  const rows = [play('One', yesterday, 10, a), play('Two', yesterday + 15 * MINUTE, 10, b), growing,
    play('Short', time - MINUTE, .2, c), play('Future', time + DAY, 5, c), null]
  assert.equal((await call('POST', '/plays', { plays: rows }, oz)).body.saved, 3)
  // The same play sent again only grows.
  const later = { ...growing, endedAt: time, playedMs: 5 * MINUTE, setMs: 5 * MINUTE }
  await call('POST', '/plays', { plays: [later] }, oz)
  await call('POST', '/plays', { plays: [growing] }, oz)
  const { stats, plays } = (await call('GET', '/activity', undefined, oz)).body
  assert.deepEqual([stats.plays, stats.songs, stats.ms, stats.sets, stats.longest, stats.streak, stats.best],
    [3, 2, 25 * MINUTE, 2, 20 * MINUTE, 2, 2])
  assert.deepEqual(stats.days.map(day => [stats.today - day.day, day.ms, day.plays]), [[1, 20 * MINUTE, 2], [0, 5 * MINUTE, 1]])
  assert.deepEqual([stats.top.songs[0].title, stats.top.songs[0].plays, plays[0].live, plays[1].live], ['One', 2, true, false])
  assert.equal((await call('GET', '/activity', undefined, friend)).body.stats.plays, 0)

  assert.equal((await call('GET', '/people/secret-login')).status, 404)
  assert.equal((await call('PATCH', '/me', { nick: 'Оз Лиг', open: true }, oz)).body.error, 'invalid-handle')
  assert.equal((await call('PATCH', '/me', { nick: 'Oz_DJ', open: true }, oz)).body.profile.open, true)
  assert.equal((await call('PATCH', '/me', { nick: 'oz_dj', open: true }, friend)).body.error, 'nick-taken')
  const page = await call('GET', '/people/oz_dj')
  assert.equal(page.body.stats.plays, 3)
  assert.equal(JSON.stringify(page.body).includes('secret-login'), false)
  assert.equal((await call('GET', '/people/oz_dj/plays?before=1.1')).body.plays.length, 0)
  await call('PATCH', '/me', { open: false, record: false }, oz)
  assert.equal((await call('GET', '/people/oz_dj')).status, 404)
  assert.equal((await call('POST', '/plays', { plays: [growing] }, oz)).body.error, 'recording-off')
  time += 3 * DAY
  assert.equal((await call('GET', '/activity', undefined, oz)).body.stats.streak, 0)
})
