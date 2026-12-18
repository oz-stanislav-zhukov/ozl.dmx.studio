'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const net = require('node:net')
const test = require('node:test')
const { startBridge } = require('../bridge.cjs')

function unusedLoopbackPort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const n = server.address().port
      server.close(err => err ? reject(err) : resolve(n))
    })
  })
}

const executable = process.env.OZL_TEST_BRIDGE
test('real offline Go child persists the NY27 switch and leaves the connection running unchanged', {
  skip: process.platform !== 'win32' || !executable,
  timeout: 18000,
}, async () => {
  const root = fs.realpathSync(os.tmpdir())
  const dir = fs.mkdtempSync(path.join(root, 'ozl-ny27-ctrl-test-'))
  let bridge
  try {
    const port = await unusedLoopbackPort()
    let local = await unusedLoopbackPort()
    if (local === port) local = await unusedLoopbackPort()
    const config = path.join(dir, 'connection.json')
    const preference = path.join(dir, 'ny27-now-playing.json')
    const initial = JSON.stringify({
      host: '127.0.0.1', user: 'desk_test', sshPort: 1,
      webAddress: '127.0.0.1:' + port, localPort: local, consoleEnabled: false, connectTimeoutSec: 1,
    })
    fs.writeFileSync(config, initial)
    // No deck can be fresh in this fixture: the only SSH destination is
    // localhost's closed port 1. A dummy token provisions but cannot publish.
    const bootstrap = { NY27_NOW_PLAYING_TOKEN: 'mock-dedicated-' + 'a'.repeat(50) }
    const profiles = path.join(path.dirname(executable), 'profiles')
    const open = async () => {
      bridge = startBridge(executable, config, profiles, bootstrap)
      const ready = await bridge.ready
      const health = await (await fetch(ready.origin + '/api/info')).json()
      assert.equal(health.connectionState.config.host, '127.0.0.1')
      assert.equal(path.resolve(health.connectionState.configPath), config)
      assert.equal(JSON.stringify(health).includes('ny27-now-playing'), false)
      const blocked = await fetch(ready.origin + '/api/internal/now-playing')
      assert.equal(blocked.status, 404)
      return ready.origin
    }
    const first = await open()
    assert.deepEqual(await bridge.nowPlaying.get(), { accepted: true,
      report: { configured: true, enabled: false, state: 'disabled' } })
    assert.equal(fs.existsSync(preference), false)
    assert.deepEqual(await bridge.nowPlaying.set(true), { accepted: true,
      report: { configured: true, enabled: true, state: 'waiting' } })
    assert.equal(fs.readFileSync(preference, 'utf8'), 'true\n')
    assert.equal((await fetch(first + '/api/info')).status, 200)
    assert.equal(fs.readFileSync(config, 'utf8'), initial)
    await bridge.close()
    await open()
    assert.equal((await bridge.nowPlaying.get()).report.enabled, true)
    assert.deepEqual(await bridge.nowPlaying.set(false), { accepted: true,
      report: { configured: true, enabled: false, state: 'disabled' } })
    assert.equal(fs.readFileSync(preference, 'utf8'), 'false\n')
    assert.equal(fs.readFileSync(config, 'utf8'), initial)
  } finally {
    if (bridge) await bridge.close()
    const checked = fs.realpathSync(dir)
    assert.equal(path.dirname(checked), root)
    assert.match(path.basename(checked), /^ozl-ny27-ctrl-test-[A-Za-z0-9]+$/)
    fs.rmSync(checked, { recursive: true, force: true, maxRetries: 4, retryDelay: 120 })
  }
})

