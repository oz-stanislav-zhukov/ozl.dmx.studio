'use strict'

// UI smoke for our own packaged Windows window. An empty, localhost-only
// profile is mandatory; never attach to a browser/bridge opened by the user.
const assert = require('node:assert/strict')
const path = require('node:path')
const os = require('node:os')
const fs = require('node:fs')
const net = require('node:net')
const { randomUUID } = require('node:crypto')
const { spawn, spawnSync } = require('node:child_process')
const wait = ms => new Promise(r => setTimeout(r, ms))
async function freePort() {
  const server = net.createServer()
  await new Promise((res, rej) => { server.once('error', rej); server.listen(0, '127.0.0.1', res) })
  const port = server.address().port
  await new Promise(res => server.close(res))
  return port
}
async function until(f, seconds, name) {
  const end = Date.now() + seconds * 1000
  let problem
  while (Date.now() < end) {
    try { const result = await f(); if (result) return result } catch (e) { problem = e.message }
    await wait(120)
  }
  throw Error(name + ' timed out' + (problem ? ': ' + problem : ''))
}
async function connect(raw) {
  const u = new URL(raw)
  assert.equal(u.hostname, '127.0.0.1')
  const sock = new WebSocket(raw)
  await new Promise((ok, fail) => { sock.onopen = ok; sock.onerror = fail })
  let next = 0
  const pending = new Map()
  sock.onmessage = e => {
    const msg = JSON.parse(e.data)
    const rec = pending.get(msg.id)
    if (!rec) return
    pending.delete(msg.id); clearTimeout(rec.timer)
    if (msg.error) rec.fail(Error(msg.error.message)); else rec.ok(msg.result)
  }
  const send = (method, params = {}) => new Promise((ok, fail) => {
    const id = ++next
    const timer = setTimeout(() => { pending.delete(id); fail(Error(method + ' timed out')) }, 4000)
    pending.set(id, { ok, fail, timer })
    sock.send(JSON.stringify({ id, method, params }))
  })
  const js = async expression => {
    const value = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (value.exceptionDetails) throw Error(value.exceptionDetails.exception?.description || 'Renderer evaluation failed')
    return value.result.value
  }
  return { send, js, close: () => sock.close() }
}

async function run() {
  if (process.platform !== 'win32' || !process.argv[2]) throw Error('Usage on Windows: node test/window-smoke.cjs path/to/app.exe [png]')
  const exe = fs.realpathSync(path.resolve(process.argv[2]))
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ozl-native-window-test-'))
  const debug = await freePort(), httpPort = await freePort(), tunnel = await freePort()
  const origin = 'http://127.0.0.1:' + httpPort
  const cfg = { host: '127.0.0.1', user: 'desk_test', sshPort: 1, consoleEnabled: false,
    connectTimeoutSec: 1, webAddress: '127.0.0.1:' + httpPort, localPort: tunnel }
  fs.writeFileSync(path.join(dir, 'connection.json'), JSON.stringify(cfg))
  const desktop = process.env.OZL_TEST_PRIVATE_DESKTOP === '1' ? 'OzlStudioQA_' + randomUUID().replaceAll('-', '') : ''
  const stdio = { windowsHide: true, shell: false, stdio: ['ignore', 'ignore', 'pipe'] }
  const proc = desktop
    ? spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', path.join(__dirname, 'private-window-launch.ps1'),
      '-Executable', exe, '-ProfilePath', dir, '-Desktop', desktop, '-DebugPort', String(debug)], stdio)
    : spawn(exe, ['--studio-profile=' + dir, '--user-data-dir=' + dir,
      '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=' + debug], stdio)
  let launchError = ''
  proc.stderr.setEncoding('utf8').on('data', text => { launchError = (launchError + text).slice(-2200) })
  proc.on('error', err => { launchError += err.message })
  const done = new Promise(r => proc.once('close', r))
  let c
  try {
    const info = await until(async () => {
      if (launchError && proc.exitCode !== null) throw Error(launchError)
      return (await fetch(origin + '/api/info')).json()
    }, 35, 'Private bridge')
    if (process.env.OZL_EXPECTED_BRIDGE_VERSION) assert.equal(info.version, process.env.OZL_EXPECTED_BRIDGE_VERSION)
    if (process.env.OZL_EXPECTED_WEB_BUNDLE) {
      const index = await (await fetch(origin)).text()
      assert.ok(index.includes(process.env.OZL_EXPECTED_WEB_BUNDLE), 'Wrong renderer bundle was embedded')
    }
    assert.equal(info.connectionState.config.host, '127.0.0.1')
    assert.equal(path.resolve(info.connectionState.configPath), path.join(dir, 'connection.json'))
    const page = await until(async () => {
      const targets = await (await fetch('http://127.0.0.1:' + debug + '/json/list')).json()
      return targets.find(p => p.type === 'page' && p.url === origin + '/')
    }, 14, 'Private window')
    c = await connect(page.webSocketDebuggerUrl)
    await until(() => c.js("document.querySelector('[data-menu=view]') && getComputedStyle(document.querySelector('.menubar')).getPropertyValue('app-region') === 'drag'"), 7, 'Vue menu and native drag')
    const verify = await c.js("(() => { const b=document.querySelector('.menubar'),v=document.querySelector('[data-menu=view]'),t=document.querySelector('.show-toolbar'),o=navigator.windowControlsOverlay,r=o?.getTitlebarAreaRect(); return { title:document.title,height:b.getBoundingClientRect().height,drag:getComputedStyle(b).getPropertyValue('app-region'),menu:getComputedStyle(v).getPropertyValue('app-region'),controls:o?.visible,toolbarRight:t.getBoundingClientRect().right,windowWidth:innerWidth,captionAvailable:r?.width,node:typeof require,process:typeof process } })()")
    if (process.env.OZL_EXPECTED_BRAND_TITLE) {
      assert.equal(verify.title, process.env.OZL_EXPECTED_BRAND_TITLE)
      assert.equal(await c.js("document.querySelector('.menubar__brand').textContent.trim()"), verify.title)
      assert.equal(await c.js("document.querySelector('.menubar__mark')?.getAttribute('viewBox')"), '0 0 16 16')
    }
    assert.equal(verify.controls, true)
    assert.equal(verify.drag, 'drag')
    assert.equal(verify.menu, 'no-drag')
    assert.equal(verify.node, 'undefined')
    assert.equal(verify.process, 'undefined')
    assert.ok(verify.height >= 30 && verify.height <= 40)
    assert.ok(verify.windowWidth - verify.toolbarRight >= 130)
    const clickAt = async selector => {
      const target = await c.js("(() => {const r=document.querySelector(" + JSON.stringify(selector) + ").getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()")
      await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...target })
      await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...target, button: 'left', clickCount: 1 })
      await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...target, button: 'left', clickCount: 1 })
    }
    await clickAt('[data-menu=view]')
    await until(() => c.js("!!document.querySelector('.menu__panel [role^=menuitem]')"), 2, 'View dropdown')
    if (process.argv[3]) {
      await wait(230)
      const shot = await c.send('Page.captureScreenshot', { format: 'png' })
      fs.writeFileSync(path.resolve(process.argv[3]), Buffer.from(shot.data, 'base64'))
    }
    await c.js("window.dispatchEvent(new KeyboardEvent('keydown',{key:'B',code:'KeyB',ctrlKey:true,shiftKey:true,bubbles:true})); true")
    await until(() => c.js("!document.querySelector('.menubar') && getComputedStyle(document.getElementById('app'),'::before').getPropertyValue('app-region') === 'drag'"), 2, 'Hidden-menu draggable caption')
    if (process.env.OZL_EXPECTED_BRAND_TITLE) {
      const fallback = await c.js("getComputedStyle(document.getElementById('app'),'::before').content")
      assert.equal(fallback, JSON.stringify(process.env.OZL_EXPECTED_BRAND_TITLE))
    }
    await c.js("window.dispatchEvent(new KeyboardEvent('keydown',{key:'B',code:'KeyB',ctrlKey:true,shiftKey:true,bubbles:true})); true")
    await until(() => c.js("!!document.querySelector('[data-menu=view]')"), 2, 'Restore same menu')
    // Move the test pointer off the title bar before clicking Help: a recreated
    // menubar can otherwise hover-switch to the View trigger below it.
    await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 640, y: 300 })
    await c.js("document.body.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true})); true")
    await clickAt('[data-menu=help]')
    await until(() => c.js("!!document.querySelector('[data-menu=help][aria-expanded=true]') && !!document.querySelector('.menu__panel .bi-book')"),
      4, 'Help dropdown')
    await clickAt('.menu__panel button:has(.bi-book)')
    await until(() => c.js("!!document.querySelector('.studio-guide__article')"), 7, 'Integrated Help guide')
    await c.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    await until(() => c.js("!document.querySelector('.studio-guide')"), 3, 'Close guide')
    await c.js("window.dispatchEvent(new KeyboardEvent('keydown',{key:',',code:'Comma',ctrlKey:true,bubbles:true})); true")
    await until(() => c.js("!!document.querySelector('.settings-workbench')"), 3, 'Integrated Settings')
    const native = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-File',
      path.join(__dirname, 'native-window-state.ps1'), '-RootPid', String(proc.pid), '-ProfilePath', dir,
      ...(desktop ? ['-Desktop', desktop] : [])],
      { windowsHide: true, encoding: 'utf8', timeout: 12000 })
    assert.equal(native.status, 0, native.stderr || native.error?.message || 'Native window test failed')
    await c.send('Page.close').catch(() => {})
    await until(async () => { try { await fetch(origin + '/api/info'); return false } catch { return true } }, 10, 'Bridge teardown')
    await Promise.race([done, wait(5000)])
    console.log(JSON.stringify({ passed: true, bridge: info.version, ...verify, help: true, settings: true,
      privateDesktop: !!desktop, nativeWindow: native.stdout.trim() }, null, 2))
  } finally {
    if (c) { await c.send('Page.close').catch(() => {}); c.close() }
    if (proc.exitCode === null && proc.signalCode === null) {
      // This specific spawned process, never an existing app or name-based match.
      proc.kill(); await Promise.race([done, wait(5000)])
    }
    const real = fs.realpathSync(dir)
    if (path.dirname(real) === fs.realpathSync(os.tmpdir()) && path.basename(real).startsWith('ozl-native-window-test-')) {
      try {
        await fs.promises.rm(real, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 })
      } catch (error) {
        if (!['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) throw error
        // Antivirus or Chromium may be releasing a cache handle. Do not mask
        // an actual test failure or target any other profile for cleanup.
        console.warn('Disposable test profile cleanup was delayed: ' + error.code)
      }
    }
  }
}
run().catch(e => { console.error(e.message || e); process.exitCode = 1 })
