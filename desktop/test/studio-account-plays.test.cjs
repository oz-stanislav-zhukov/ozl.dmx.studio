'use strict'

const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { EventEmitter } = require('node:events')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const { createPlayDelivery, createPlaysRPC } = require('../studio-account-plays.cjs')

const play = title => ({ id: randomUUID(), title, playedMs: 40_000 })

test('plays wait on disk without a link and stay with their account', async t => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ozl-plays-'))
  t.after(() => fs.rmSync(profile, { recursive: true, force: true }))
  const sent = []
  let login = 'oz', online = false, next = [play('One')], asked
  const rpc = { read: async (on, after) => { asked = [on, after]; const plays = next; next = []; return { cursor: 7, plays } } }
  const account = { recording: async () => login, sendPlays: async (who, rows) => {
    if (!online) throw Error('offline')
    sent.push([who, rows.map(row => row.title)])
  } }
  const make = () => createPlayDelivery({ profile, rpc, account })
  await make().run()
  assert.deepEqual([sent, asked], [[], [true, 0]])
  login = 'friend'; online = true
  await make().run()
  assert.deepEqual(sent, [])
  login = 'oz'; next = [play('Two')]
  const delivery = make()
  await delivery.run()
  assert.deepEqual(sent, [['oz', ['One', 'Two']]])
  assert.equal(fs.existsSync(path.join(profile, 'studio-account-plays.json')), false)
  login = null
  await delivery.run()
  assert.deepEqual([asked, sent.length], [[false, 7], 1])
})

test('the pipe ignores foreign lines and gives up after closing', async () => {
  const lines = new EventEmitter(), wrote = []
  const rpc = createPlaysRPC({ write: text => wrote.push(text) }, lines)
  const answer = rpc.read(true, 3)
  assert.equal(wrote[0], 'ozl.studio.plays/v1 {"id":1,"on":true,"after":3}\n')
  assert.equal(await rpc.read(true, 3), null)
  lines.emit('line', 'ozl.studio.plays/v1 {"id":9,"cursor":1,"plays":[]}')
  lines.emit('line', 'ozl.studio.plays/v1 {"id":1,"cursor":4,"plays":[]}')
  assert.equal((await answer).cursor, 4)
  const last = rpc.read(true, 4)
  rpc.close()
  assert.equal(await last, null)
})
