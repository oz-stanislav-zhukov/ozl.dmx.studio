'use strict'

const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { EventEmitter } = require('node:events')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const { createLightShare, createLiveShare, createPlayDelivery, createPlaysRPC } = require('../studio-account-plays.cjs')

const play = title => ({ id: randomUUID(), title, playedMs: 40_000 })

test('plays wait on disk without a link and stay with their account', async t => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ozl-plays-'))
  t.after(() => fs.rmSync(profile, { recursive: true, force: true }))
  const sent = []
  let login = 'oz', online = false, next = [play('One')], asked
  const rpc = { read: async (on, after) => { asked = [on, after]; const plays = next; next = []; return { cursor: 7, plays } } }
  let on = true
  const account = { playing: async () => ({ login, on }), sendPlays: async (who, rows) => {
    if (!online || who !== login) throw Error('offline')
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
  // The switch is off: the play is kept here and leaves when it is on again.
  on = false; next = [play('Three')]
  await delivery.run()
  assert.deepEqual([asked[0], sent.length], [true, 1])
  assert.equal(JSON.parse(fs.readFileSync(path.join(profile, 'studio-account-plays.json'))).oz[0].quiet, true)
  on = true
  await delivery.run()
  assert.deepEqual(sent[1], ['oz', ['Three']])
  login = null
  await delivery.run()
  assert.deepEqual([asked, sent.length], [[false, 7], 2])
})

test('a new player starts a new set and the old one keeps what they played', async t => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ozl-plays-'))
  t.after(() => fs.rmSync(profile, { recursive: true, force: true }))
  const sent = [], asked = []
  let login = 'oz', next = [play('One')]
  const rpc = { read: async on => { asked.push(on); const plays = on ? next : []; next = []; return { cursor: 1, plays } } }
  const delivery = createPlayDelivery({ profile, rpc, account: { playing: async () => ({ login, on: true }),
    sendPlays: async (who, rows) => { sent.push([who, rows[0].title, !!rows[0].closed]) } } })
  await delivery.run()
  login = 'friend'; next = [play('Last of oz')]
  await delivery.run()
  next = [play('First of friend')]
  await delivery.run()
  assert.deepEqual(sent, [['oz', 'One', false], ['oz', 'Last of oz', true], ['friend', 'First of friend', false]])
  assert.deepEqual(asked, [true, true, false, true, true])
})

test('the pipe ignores foreign lines and gives up after closing', async () => {
  const lines = new EventEmitter(), wrote = []
  const rpc = createPlaysRPC({ write: text => wrote.push(text) }, lines)
  const turn = () => new Promise(setImmediate)
  const answer = rpc.read(true, 3), second = rpc.live()
  await turn()
  assert.equal(wrote[0], 'ozl.studio.plays/v1 {"id":1,"on":true,"after":3}\n')
  assert.equal(wrote.length, 1, 'one question at a time')
  lines.emit('line', 'ozl.studio.plays/v1 {"id":9,"cursor":1,"plays":[]}')
  lines.emit('line', 'ozl.studio.plays/v1 {"id":1,"cursor":4,"plays":[]}')
  assert.equal((await answer).cursor, 4)
  await turn()
  assert.equal(wrote[1], 'ozl.studio.plays/v1 {"id":2,"on":true,"live":true}\n')
  lines.emit('line', 'ozl.studio.plays/v1 {"id":2,"live":[]}')
  assert.deepEqual((await second).live, [])
  const last = rpc.read(true, 4)
  await turn()
  rpc.close()
  assert.equal(await last, null)
})

test('what plays now is told on change, repeated while it plays and told again after a lost link', async () => {
  const sent = []
  let live = [], online = true, login = 'oz'
  const share = createLiveShare({ rpc: { live: async () => ({ live }) }, repeat: 50, account: { recording: async () => login,
    sendLive: async (who, rows) => { if (!online) throw Error('offline'); sent.push(rows.length) } } })
  await share.run()
  assert.deepEqual(sent, [], 'silence needs no message')
  live = [{ title: 'One', artist: '' }]
  await share.run(); await share.run()
  assert.deepEqual(sent, [1])
  await new Promise(done => setTimeout(done, 60))
  await share.run()
  assert.deepEqual(sent, [1, 1])
  online = false; live = []
  await share.run()
  online = true
  await share.run(); await share.run()
  assert.deepEqual(sent, [1, 1, 0])
  login = null; live = [{ title: 'Two', artist: '' }]
  await share.run()
  assert.equal(sent.length, 3, 'nothing leaves while recording is off')
})

test('the light mark shows only while the output runs', async () => {
  const sent = []
  let login = null, on = false
  const share = createLightShare({ running: async () => on, account: { lighting: async () => login, sendLight: async (...row) => { sent.push(row) } } })
  await share.run()
  login = 'oz'
  await share.run()
  assert.deepEqual(sent, [])
  on = true
  await share.run(); await share.run()
  assert.deepEqual(sent, [['oz', true]])
  login = 'friend'
  await share.run()
  on = false
  await share.run(); await share.run()
  assert.deepEqual(sent.slice(1), [['oz', false], ['friend', true], ['friend', false]])
})
