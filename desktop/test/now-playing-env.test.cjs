'use strict'

const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const test = require('node:test')
const { consumeNowPlayingEnv, bridgeChildEnv } = require('../bridge.cjs')
const { createNowPlayingRPC, isLocalPublisherFrame } = require('../ny27-now-playing.cjs')

test('Windows provisioning strips values before the renderer and does not send an enable flag', () => {
  const token = 'fixture-only-' + 'a'.repeat(50)
  const env = { PATH: 'keep', ny27_now_playing_enabled: '1', NY27_NOW_PLAYING_TOKEN: token }
  const child = consumeNowPlayingEnv(env, 'win32')
  assert.deepEqual(env, { PATH: 'keep' })
  assert.deepEqual(child, { NY27_NOW_PLAYING_TOKEN: token })
  assert.deepEqual(bridgeChildEnv(child, env, 'win32'), { ...env, ...child })
  assert.deepEqual(bridgeChildEnv(child, { ...env, NY27_NOW_PLAYING_ENABLED: '1' }, 'win32'), { ...env, ...child })
})

test('other platforms and an unapproved child environment never receive the token', () => {
  const input = { NY27_NOW_PLAYING_TOKEN: 'test-only' }
  assert.deepEqual(bridgeChildEnv(input, { ...input, KEEP: 'ok' }, 'darwin'), { KEEP: 'ok' })
  assert.deepEqual(bridgeChildEnv(undefined, { ...input, KEEP: 'ok' }, 'win32'), { KEEP: 'ok' })
  const mac = { ...input }
  assert.equal(consumeNowPlayingEnv(mac, 'darwin'), undefined)
  assert.deepEqual(mac, {})
})

test('publisher IPC accepts only the trusted local top-level Studio contents', () => {
  const origin = 'http://127.0.0.1:27836'
  const frame = { url: origin + '/' }
  const contents = { mainFrame: frame }
  assert.equal(isLocalPublisherFrame({ sender: contents, senderFrame: frame }, contents, origin), true)
  assert.equal(isLocalPublisherFrame({ sender: {}, senderFrame: frame }, contents, origin), false)
  assert.equal(isLocalPublisherFrame({ sender: contents, senderFrame: { url: frame.url } }, contents, origin), false)
  frame.url = 'https://ny27.ozliginus.com/admin'
  assert.equal(isLocalPublisherFrame({ sender: contents, senderFrame: frame }, contents, origin), false)
  frame.url = origin + '/?pretend'
  assert.equal(isLocalPublisherFrame({ sender: contents, senderFrame: frame }, contents, origin), false)
})

test('private child pipe sends only a boolean, rejects extra data and serializes Get before Set', async () => {
  const lines = new EventEmitter()
  const wire = []
  const prefix = 'ozl.ny27.now-playing/v1 '
  const rpc = createNowPlayingRPC({ write(line, callback) {
    wire.push(JSON.parse(line.slice(prefix.length)))
    callback()
  } }, lines)
  const valid = { configured: true, enabled: false, state: 'disabled' }
  const reply = (id, report = valid) => lines.emit('line', prefix + JSON.stringify({ id, accepted: true, report }))
  try {
    const a = rpc.get()
    const b = rpc.set(true)
    assert.deepEqual(wire, [{ id: 1, op: 'get' }])
    reply(99)
    reply(1, { ...valid, token: 'must-not-escape' })
    assert.equal(wire.length, 1)
    reply(1)
    assert.deepEqual((await a).report, valid)
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(wire[1], { id: 2, op: 'set', enabled: true })
    reply(2, { ...valid, enabled: true, state: 'waiting' })
    assert.equal((await b).report.enabled, true)
    await assert.rejects(rpc.set('true'))
  } finally { rpc.close() }
})

