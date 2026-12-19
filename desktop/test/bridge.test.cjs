'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const net = require('node:net')
const { prepareConfig, readSettings, isLoopbackOrigin, matchReady, localDefaults, startBridge } = require('../bridge.cjs')
const { sameOrigin, approvedExternal, validConsole } = require('../policy.cjs')

function temp(t) {
  const prefix = path.join(os.tmpdir(), 'ozl-desktop-test-')
  const dir = fs.mkdtempSync(prefix)
  t.after(() => {
    const actual = fs.realpathSync(dir)
    if (path.dirname(actual) === fs.realpathSync(os.tmpdir()) && path.basename(actual).startsWith('ozl-desktop-test-')) {
      fs.rmSync(actual, { recursive: true, force: true })
    }
  })
  return dir
}

test('first launch copies only device fields, never secrets, old ports or later changes', t => {
  const dir = temp(t)
  const old = path.join(dir, 'old.json')
  fs.writeFileSync(old, JSON.stringify({ host: 'deck.local', user: 'dj', sshPort: 2200,
    remotePort: 27000, webAddress: '0.0.0.0:7821', localPort: 28000, key: 'not imported' }))
  const data = path.join(dir, 'data')
  const file = prepareConfig(data, [old])
  const c = readSettings(file)
  assert.equal(c.host, 'deck.local')
  assert.equal(c.sshPort, 2200)
  assert.equal(c.webAddress, localDefaults.webAddress)
  assert.equal(c.localPort, localDefaults.localPort)
  assert.equal(c.key, undefined)
  fs.writeFileSync(file, '{"host":"my-choice.local"}')
  assert.equal(readSettings(prepareConfig(data, [old])).host, 'my-choice.local')
  assert.equal(readSettings(old).localPort, 28000)
})

test('trust only child readiness records and expected numeric loopback origins', () => {
  assert.deepEqual(matchReady('ozl.dmx.studio v0.6.6: http://127.0.0.1:17836'),
    { version: '0.6.6', origin: 'http://127.0.0.1:17836' })
  assert.equal(isLoopbackOrigin('http://[::1]:5000'), true)
  for (const value of ['http://127.0.0.1.evil.invalid', 'file:///C:/file', 'https://127.0.0.1',
    'http://user@127.0.0.1:17836', 'http://127.0.0.1:17836/action']) assert.equal(isLoopbackOrigin(value), false)
  assert.equal(matchReady('ozl.dmx.studio v0.6.6: http://remote.invalid'), undefined)
})

test('cross-origin navigation and unapproved system links are rejected', () => {
  const origin = 'http://127.0.0.1:17836'
  assert.equal(sameOrigin(origin + '/api/status', origin), true)
  assert.equal(sameOrigin(origin + '1/', origin), false)
  assert.equal(approvedExternal('https://github.com/Cd1s/EngineX-OS/releases'), true)
  assert.equal(approvedExternal('https://ny27.ozliginus.com/@oz_dj'), true)
  assert.equal(approvedExternal('https://ny27.ozliginus.com/@oz/../admin'), false)
  for (const url of ['https://enginedj.com.evil.invalid/', 'https://enginedj.com:8888',
    'https://user:pass@enginedj.com/', 'file:///etc/hosts', 'https://github.com/elsewhere/project']) {
    assert.equal(approvedExternal(url), false)
  }
  assert.equal(validConsole('http://127.0.0.1:27881/', 'http://127.0.0.1:27881'), true)
  assert.equal(validConsole('http://127.0.0.1:27880', 'http://127.0.0.1:27881'), false)
  assert.equal(validConsole('http://127.0.0.1:27881/api/action', 'http://127.0.0.1:27881'), false)
})

async function bind() {
  const server = net.createServer(socket => socket.end())
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  return server
}
async function release(server) {
  await new Promise(resolve => server.close(resolve))
}

const binary = process.env.OZL_TEST_BRIDGE
test('real offline bridge serves Vue and verified API, refuses occupied port and exits on parent EOF', {
  skip: !binary, timeout: 18000,
}, async t => {
  const dir = temp(t)
  const releasePort = async () => { const s = await bind(); const p = s.address().port; await release(s); return p }
  const webPort = await releasePort()
  const localPort = await releasePort()
  const file = path.join(dir, 'connection.json')
  fs.writeFileSync(file, JSON.stringify({ host: '127.0.0.1', user: 'desk_test', sshPort: 1,
    webAddress: '127.0.0.1:' + webPort, localPort, consoleEnabled: false, connectTimeoutSec: 1 }))
  const profiles = path.join(path.dirname(binary), 'profiles')
  const b = startBridge(binary, file, profiles)
  t.after(() => b.close())
  const { origin } = await b.ready
  const info = await (await fetch(origin + '/api/info')).json()
  assert.equal(path.resolve(info.connectionState.configPath), path.resolve(file))
  assert.equal(info.connectionState.config.host, '127.0.0.1')
  assert.match(await (await fetch(origin)).text(), /id="app"/)
  assert.ok((await (await fetch(origin + '/api/profiles')).json()).length >= 2)
  const second = startBridge(binary, file, profiles)
  await assert.rejects(second.ready)
  await second.close()
  assert.equal((await fetch(origin + '/api/info')).status, 200)
  await b.close()
  await assert.rejects(fetch(origin + '/api/info', { signal: AbortSignal.timeout(600) }))
})
