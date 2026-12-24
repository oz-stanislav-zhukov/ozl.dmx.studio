import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { openDB } from '../db.js'
import { createLive } from '../live.js'
import { createPanel } from '../panel.js'
import { createPlays } from '../plays.js'
import { createStage } from '../stage.js'

const MINUTE = 60_000
const pc = { account: 'oz', device: 'pc' }, mac = { account: 'oz', device: 'mac' }, friend = { account: 'friend', device: 'air' }
const page = () => { const out = []; return { out, writableNeedDrain: false, writeHead() {}, write: text => out.push(text), on() {}, end() {} } }

test('one play told by two Studios is one row and its time counts once', t => {
  const directory = mkdtempSync(join(tmpdir(), 'ozl-several-')), db = openDB(directory)
  t.after(() => { db.close(); rmSync(directory, { recursive: true, force: true }) })
  for (const id of ['oz', 'friend']) db.prepare(`INSERT INTO accounts (id, login, created, salt, auth, wrapped, recovery_auth, recovery_wrapped)
    VALUES (?, ?, 0, '', '', '', '', '')`).run(id, id)
  const start = Date.UTC(2026, 11, 24, 12)
  let time = start + 10 * MINUTE
  const plays = createPlays(db, () => time), a = randomUUID(), b = randomUUID()
  const row = (set, from, to, extra) => ({ id: randomUUID(), set, title: 'One', artist: 'A', startedAt: start + from * MINUTE, endedAt: start + to * MINUTE,
    playedMs: (to - from) * MINUTE, setMs: (to - from) * MINUTE, offset: 300, closed: false, ...extra })
  const first = row(a, 0, 4), second = row(b, .1, 4.1)
  plays.add(pc, { plays: [first] })
  plays.add(mac, { plays: [second] })
  // The first computer went away, the second one goes on.
  plays.add(mac, { plays: [{ ...second, endedAt: start + 6 * MINUTE, playedMs: 5.9 * MINUTE, setMs: 5.9 * MINUTE, closed: true }] })
  plays.add(pc, { plays: [{ ...first, closed: true }] })
  const stats = plays.stats('oz')
  assert.equal(stats.plays, 1)
  assert.ok(Math.abs(stats.ms - 6 * MINUTE) < 2000, String(stats.ms))
  assert.ok(Math.abs(plays.list('oz').plays[0].ms - 6 * MINUTE) < 2000)
  // The same track again in the same set is another play.
  time = start + 20 * MINUTE
  plays.add(pc, { plays: [row(a, 12, 15)] })
  assert.equal(plays.stats('oz').plays, 2)
  // Kept while silent on a computer of another account: already told.
  plays.add(friend, { plays: [row(randomUUID(), 12.1, 15, { quiet: true })] })
  assert.equal(plays.stats('friend').plays, 0)
  plays.add(friend, { plays: [row(randomUUID(), 17, 19, { quiet: true })] })
  assert.equal(plays.stats('friend').plays, 1)
})

test('light and sound come from one Studio, the next one takes over after silence', t => {
  let time = 1_000_000
  const stage = createStage(() => time)
  t.after(() => stage.close())
  const res = page()
  stage.open(res, true)
  const light = who => stage.put(who, { on: true, frames: [[0, 'AAAA']], sent: time }).watching
  let sample = 0
  const sound = (who, at = sample) => stage.sound(who, { codec: 'opus', rate: 48000, channels: 2, sent: time,
    packets: Array.from({ length: 50 }, (_, i) => [at + i * 960, 'AAAA', 1000 - i * 20]) }).listening
  assert.deepEqual([light(pc), light(friend), light(mac), light(pc)], [1, 0, 0, 1])
  sound(pc)
  stage.hls('live.m3u8', 'viewer')
  assert.equal(sound(friend, 900_000_000), 0, 'the second sound is not mixed in')
  for (let i = 0; i < 4; i++) { time += 1000; sample += 48000; sound(pc); light(pc) }
  stage.hls('live.m3u8', 'viewer')
  const before = stage.hls('live.m3u8', 'viewer').body.toString()
  assert.equal(before.includes('DISCONTINUITY\n'), false)
  time += 5001
  assert.deepEqual([light(friend), light(pc)], [1, 0])
  stage.hls('live.m3u8', 'viewer')
  assert.equal(sound(friend, 7), 1)
  time += 1000; sound(friend, 48007)
  const after = stage.hls('live.m3u8', 'viewer').body.toString()
  assert.ok(after.includes('#EXT-X-DISCONTINUITY\n'), 'the same playlist goes on after a break')
  assert.equal(after.match(/MEDIA-SEQUENCE:(\d+)/)[1], before.match(/MEDIA-SEQUENCE:(\d+)/)[1])
})

test('sound without light is on air', t => {
  let time = 1_000_000
  const stage = createStage(() => time)
  t.after(() => stage.close())
  const res = page()
  stage.sound(pc, { codec: 'opus', rate: 48000, channels: 2, packets: [], sent: time })
  stage.open(res, false)
  assert.equal(stage.state().live, true)
  assert.match(res.out.join(''), /"live":true,"sound":true,"lamps":false/)
  time += 6000
  assert.equal(stage.state().live, false)
})

test('decks and Now playing follow one computer of the account', t => {
  let time = 1_000_000
  const live = createLive(() => time, () => 'oz'), panel = createPanel(() => time, () => 'oz')
  t.after(() => { live.close(); panel.close() })
  const one = [{ title: 'One', artist: '' }], two = [{ title: 'Two', artist: '' }]
  live.put(pc, { live: one }); live.put(mac, { live: two })
  assert.equal(live.get('oz')[0].title, 'One')
  live.put(mac, { live: [] })
  assert.equal(live.get('oz')[0].title, 'One', 'a stop on the second does not silence the first')
  live.put(mac, { live: two }); live.put(pc, { live: [] })
  assert.equal(live.get('oz')[0].title, 'Two')
  live.putLight(pc, { on: true }); live.putLight(friend, { on: true })
  assert.equal(live.lighting(), 'oz')
  const res = page()
  panel.open('oz', res)
  const frame = { deckPresentationV1: { decks: [{ deck: 1, generation: 'aa', waveform: true }] } }
  assert.deepEqual([panel.put(pc, { frame }).watching, panel.put(mac, { frame }).watching], [1, 0])
  time += 9001
  assert.equal(panel.put(mac, { frame }).watching, 1)
})
