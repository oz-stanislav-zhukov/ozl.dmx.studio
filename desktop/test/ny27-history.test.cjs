'use strict'

const assert = require('node:assert/strict')
const test = require('node:test')
const { EventEmitter } = require('node:events')
const { createNowPlayingRPC, createHistoryRPC } = require('../ny27-now-playing.cjs')
const { createPublisherKeyControl } = require('../ny27-publisher-key.cjs')

function runtime() {
  let on = false
  return {
    called: [], fail: false,
    async get() {
      this.called.push('get')
      if (this.fail) throw Error('Older helper or blocked confirmation')
      return { accepted: true, report: { configured: true, enabled: on, state: on ? 'active' : 'disabled' } }
    },
    async set(value) {
      assert.equal(typeof value, 'boolean')
      this.called.push(value)
      on = value
      return this.get()
    },
  }
}

test('simultaneous private pipes reject swapped prefix and discard foreign reply data', async () => {
  const writes = [], lines = new EventEmitter()
  const input = { write(wire, cb) { writes.push(wire); cb() } }
  const now = createNowPlayingRPC(input, lines), history = createHistoryRPC(input, lines)
  const a = now.get(), b = history.get()
  assert.equal(writes[0], 'ozl.ny27.now-playing/v1 {"id":1,"op":"get"}\n')
  assert.equal(writes[1], 'ozl.ny27.history/v1 {"id":1,"op":"get"}\n')
  const reply = (enabled, more = {}) => JSON.stringify({id: 1, accepted: true,
    report: {configured: true, enabled, state: enabled ? 'active' : 'disabled', ...more}})
  lines.emit('line', 'ozl.ny27.history/v1 ' + reply(true, {token: 'unexpected'}))
  lines.emit('line', 'ozl.ny27.history/v1 ' + reply(false))
  lines.emit('line', 'ozl.ny27.now-playing/v1 ' + reply(true))
  assert.equal((await a).report.enabled, true)
  assert.equal((await b).report.enabled, false)
  await assert.rejects(history.set(1))
  now.close()
  const pending = history.set(true)
  history.close()
  await assert.rejects(pending)
  assert.equal(lines.listenerCount('line'), 0)
})

test('history is a separate explicit choice; changing the shared publisher key stops both', async () => {
  let committed = 0
  const vault = { available: async () => true, exists: async () => true,
    prepare: async () => ({commit: async () => { ++committed }, discard: async () => {}}),
    clear: async () => {++committed},
  }
  const now = runtime(), hist = runtime()
  const control = createPublisherKeyControl(vault, now, 'saved', hist)
  assert.equal((await control.historyStatus()).report.enabled, false)
  await control.setPublishing(true)
  assert.equal((await control.historyStatus()).report.enabled, false)
  await control.setHistory(true)
  assert.equal((await control.historyStatus()).report.enabled, true)
  await control.setPublishing(false)
  assert.equal((await control.historyStatus()).report.enabled, true)
  hist.fail = true
  assert.equal((await control.clear()).code, 'pause-unconfirmed')
  assert.equal(committed, 0)
  hist.fail = false
  await control.setPublishing(true)
  const save = control.save('a'.repeat(43))
  const reenable = control.setHistory(true)
  assert.equal((await save).code, 'restart-required')
  assert.equal((await reenable).accepted, false)
  assert.deepEqual((await Promise.all([now.get(), hist.get()])).map(r => r.report.enabled), [false,false])
  assert.equal(committed, 1)
  assert.equal((await control.setPublishing(true)).accepted, false)
  assert.equal((await control.historyStatus()).report.state, 'restart-required')
  assert.equal((await control.clear()).code, 'removed')
  assert.equal((await control.historyStatus()).report.state, 'not-configured')
})
