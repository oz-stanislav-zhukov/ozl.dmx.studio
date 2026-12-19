'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { secureSession } = require('../policy.cjs')

test('only the Studio page itself may use a MIDI keyboard', () => {
  let request, check
  secureSession({
    setPermissionRequestHandler: f => { request = f }, setPermissionCheckHandler: f => { check = f },
    setDevicePermissionHandler() {}, webRequest: { onBeforeRequest() {} },
  }, () => 'http://127.0.0.1:9100')
  const ask = (permission, requestingUrl) => { let ok; request(null, permission, v => { ok = v }, { requestingUrl }); return ok }
  assert.equal(ask('midi', 'http://127.0.0.1:9100/'), true)
  assert.equal(ask('midiSysex', 'http://127.0.0.1:9100/'), true)
  assert.equal(check(null, 'midi', 'http://127.0.0.1:9100/'), true)
  for (const [permission, url] of [['midiSysex', 'https://example.com/'], ['midi', 'https://example.com/'], ['midi', undefined], ['media', 'http://127.0.0.1:9100/']]) {
    assert.equal(ask(permission, url), false)
    assert.equal(check(null, permission, url), false)
  }
})
