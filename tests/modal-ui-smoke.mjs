// Offline modal regression: node tests/modal-ui-smoke.mjs <isolated-vite-dist>
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

if (!process.argv[2]) throw Error('Pass the path to an isolated Vite dist')
const dist = await fs.realpath(process.argv[2])
const tmp = await fs.realpath(os.tmpdir())
const profile = await fs.mkdtemp(path.join(tmp, 'ozl-modal-smoke-'))
const mime = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.woff': 'font/woff', '.woff2': 'font/woff2' }
const writes = []
const status = { running: false, config: { outputs: [], patch: [] }, profiles: {}, capabilities: {} }
const config = {
  host: 'fixture.invalid', user: 'fixture', sshPort: 22, localPort: 17801, remotePort: 17802,
  consoleEnabled: false, localConsolePort: 27801, remoteConsolePort: 27802,
  webAddress: '127.0.0.1:17800', connectTimeoutSec: 8, keepAliveSec: 15, keepAliveCount: 3,
}
const server = createServer(async (req, res) => {
  const route = new URL(req.url, 'http://127.0.0.1').pathname
  const reply = (type, value, code = 200) => {
    res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' })
    res.end(value)
  }
  const json = value => reply('application/json', JSON.stringify(value))
  if (req.method !== 'GET') {
    writes.push(route)
    return reply('text/plain', 'Mutations are forbidden in this mock', 405)
  }
  if (route === '/api/status') return json(status)
  if (route === '/api/info') return json({ version: 'modal test' })
  if (route === '/api/profiles') return json([])
  if (route === '/api/connection') return json({ config, active: config, connected: true, configPath: 'test/connection.json' })
  const rel = route === '/' ? 'index.html' : /^\/assets\/[A-Za-z0-9_.-]+$/.test(route) ? route.slice(1) : null
  if (!rel) return reply('text/plain', '', 404)
  try {
    const file = await fs.realpath(path.join(dist, rel))
    if (path.dirname(file) !== dist && path.dirname(file) !== path.join(dist, 'assets')) return reply('text/plain', '', 404)
    return reply(mime[path.extname(file)] || 'application/octet-stream', await fs.readFile(file))
  } catch { if (!res.headersSent) reply('text/plain', '', 404) }
})
await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
const origin = `http://127.0.0.1:${server.address().port}`
const exe = path.join(process.env['ProgramFiles(x86)'] || 'C:/Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe')
const child = spawn(exe, [
  '--headless', '--disable-gpu', '--disable-extensions', '--disable-sync', '--disable-background-networking',
  '--disable-component-update', '--no-first-run', '--no-default-browser-check', '--window-size=1366,768',
  '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank',
], { windowsHide: true, stdio: 'ignore' })
const errors = []
child.on('error', e => errors.push(e.message))
const exited = new Promise(resolve => child.once('exit', resolve))
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const pending = new Map()
let seq = 0, socket
async function until(test, message) {
  const deadline = Date.now() + 7000
  do {
    const value = await test()
    if (value) return value
    await wait(35)
  } while (Date.now() < deadline)
  throw Error('Timed out: ' + message)
}
function send(method, params={}) {
  return new Promise((resolve, reject) => {
    const id = ++seq
    const timer = setTimeout(() => { pending.delete(id); reject(Error('CDP timeout: ' + method)) }, 7000)
    pending.set(id, msg => { clearTimeout(timer); msg.error ? reject(Error(msg.error.message)) : resolve(msg.result) })
    socket.send(JSON.stringify({ id, method, params }))
  })
}
async function js(expression) {
  const found = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (found.exceptionDetails) throw Error(found.exceptionDetails.exception?.description || found.exceptionDetails.text)
  return found.result.value
}
const el = selector => `document.querySelector(${JSON.stringify(selector)})`
const exists = selector => until(() => js('!!' + el(selector)), selector)
const gone = selector => until(() => js('!' + el(selector)), selector + ' to close')
const layer = id => `[data-modal-id="${id}"]`
const bg = { x: 5, y: 5 }
const bounds = selector => js(`(()=>{const r=${el(selector)}.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()`)
async function gesture(a, b=a) {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...a })
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...a, button: 'left', buttons: 1, clickCount: 1 })
  if (a !== b) await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...b, button: 'left', buttons: 1 })
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...b, button: 'left', buttons: 0, clickCount: 1 })
}
async function click(selector) { await exists(selector); await gesture(await bounds(selector)) }
async function key(name, vk, modifiers = 0) {
  const params = { key: name, code: name, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers }
  const input = name === 'Enter'
    ? { type: 'keyDown', text: '\r', unmodifiedText: '\r' }
    : { type: 'rawKeyDown' }
  await send('Input.dispatchKeyEvent', { ...params, ...input })
  await send('Input.dispatchKeyEvent', { ...params, type: 'keyUp' })
}
const fill = (selector,value) => js(`(()=>{const i=${el(selector)};i.value=${JSON.stringify(value)};i.dispatchEvent(new Event('input',{bubbles:true}));i.focus()})()`)
async function openHelp() {
  await exists('[data-menu="help"]')
  await js(el('[data-menu="help"]') + '.focus()')
  await key('ArrowDown', 40)
  await exists('.studio-menu [role=menuitem]')
  await key('Enter', 13)
  await exists(layer('studio-guide'))
}

try {
  const port = await until(async () => {
    try { return (await fs.readFile(path.join(profile, 'DevToolsActivePort'),'utf8')).split(/\r?\n/)[0] } catch { return '' }
  }, 'isolated Edge')
  const pages = await fetch('http://127.0.0.1:' + port + '/json/list').then(r => r.json())
  socket = new WebSocket(pages.find(p => p.type === 'page').webSocketDebuggerUrl)
  await new Promise((r,j) => { socket.onopen = r; socket.onerror = j })
  socket.onmessage = event => {
    const msg = JSON.parse(event.data)
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id) }
    if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.text)
  }
  await send('Page.enable'); await send('Runtime.enable')
  await send('Network.enable')
  await send('Network.setBlockedURLs', { urls: ['https://*', 'http://*.invalid/*'] })
  await send('Emulation.setFocusEmulationEnabled', { enabled: true })
  await send('Page.navigate', { url: origin })

  const guide = layer('studio-guide')
  await openHelp()
  await until(() => js("document.activeElement.id==='studio-guide-search'"), 'guide search focus')
  await wait(210)
  const guideHeader = await bounds(guide + ' .ui-modal__header h2')
  await gesture(guideHeader)
  assert(await js('!!' + el(guide)), 'click inside must not close')
  await gesture(guideHeader, bg)
  assert(await js('!!' + el(guide)), 'drag from content to backdrop must not close')
  await gesture(bg, guideHeader)
  assert(await js('!!' + el(guide)), 'drag from backdrop to content must not close')
  await gesture(bg, { x: 130, y: 5 })
  assert(await js('!!' + el(guide)), 'moving across backdrop is not a click')
  await gesture(bg)
  const css = await js(`(()=>{const layer=${el(guide)};const s=getComputedStyle(layer.querySelector('.ui-modal'));return [layer.dataset.state,s.animationDuration,s.transform]})()`)
  assert.deepEqual(css, ['closing', '0.11s', 'none'])
  await gone(guide)
  assert.equal(await js('document.activeElement.dataset.menu'), 'help')

  const settings = layer('settings')
  const guard = layer('discard-settings')
  const rail = '.rail__btn[aria-label="Настройки"]'
  await click(rail)
  await exists(settings)
  await click('#studio-setting-connection')
  await exists('#conn-host')
  await fill('#conn-host', 'pending.invalid')
  await click('#studio-setting-appearance')
  await gesture(bg)
  await exists(guard)
  assert(await js(el(settings) + ".hasAttribute('inert')"))
  await until(() => js("document.activeElement.hasAttribute('data-keep-editing')"), 'safe default')
  await gesture(bg)
  assert(await js('!!' + el(guard)), 'backdrop must not answer a confirmation')
  await key('Tab', 9, 8)
  assert(await js(el(guard) + '.contains(document.activeElement)'), 'Shift+Tab must stay in topmost dialog')
  await key('Escape', 27)
  await gone(guard)
  assert(await js('!!' + el(settings)), 'Escape only closes top guard')
  assert.equal(await js(el('#conn-host') + '.value'), 'pending.invalid')
  assert.equal(await js('document.activeElement.id'), 'studio-setting-appearance')
  await click(settings + ' .ui-modal__close')
  await exists(guard)
  await until(() => js("document.activeElement.hasAttribute('data-keep-editing')"), 'safe default after close button')
  await key('Enter', 13)
  await gone(guard)
  assert(await js('!!' + el(settings)), 'Enter on default means keep editing')
  await gesture(bg)
  await exists(guard)
  await click(guard + ' .ui-modal__footer .ui-button--danger')
  await gone(guard)
  await gone(settings)
  assert(await js('document.activeElement.matches(' + JSON.stringify(rail) + ')'))

  const json = layer('json-outputs')
  const jsonGuard = layer('discard-json')
  const openJSON = async () => {
    await click('[data-menu="tools"]')
    await exists('.studio-menu [role=menuitem]')
    const index = await js("Array.from(document.querySelectorAll('.studio-menu button')).findIndex(b=>b.querySelector('.bi-terminal'))")
    assert(index >= 0)
    await click(`.studio-menu button:nth-of-type(${index + 1})`)
    await exists(json + ' textarea')
  }
  await openJSON()
  await gesture(bg)
  await gone(json)
  await openJSON()
  await fill(json + ' textarea', '[  ]')
  await gesture(bg)
  await exists(jsonGuard)
  await gesture(bg)
  assert(await js('!!' + el(jsonGuard)))
  await key('Escape', 27)
  await gone(jsonGuard)
  assert.equal(await js(el(json + ' textarea') + '.value'), '[  ]')
  assert(await js('document.activeElement.matches(' + JSON.stringify(json + ' textarea') + ')'))
  await click(json + ' .ui-modal__footer .ui-button--quiet')
  await exists(jsonGuard)
  await key('Escape', 27)
  await gone(jsonGuard)
  assert(await js('!!' + el(json)))
  await click(json + ' .ui-modal__footer .ui-button--primary')
  await gone(json)

  await click(rail)
  await exists(settings)
  await click('#studio-setting-effects')
  await click('[role="switch"][aria-label="Меньше анимаций"]')
  await until(() => js("document.documentElement.dataset.uiMotion==='reduced'"), 'reduced motion preference')
  await gesture(bg)
  await gone(settings)
  await openHelp()
  assert.deepEqual(await js(`(()=>{const s=getComputedStyle(${el(guide)}.querySelector('.ui-modal'));return [s.animationName,s.transform]})()`), ['ui-modal-fade-in','none'])
  await gesture(bg)
  await gone(guide)

  await openHelp()
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 })
  await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...bg, id: 1 }] })
  await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await gone(guide)

  assert.deepEqual(writes, [])
  assert.deepEqual(errors, [])
  console.log('PASS: backdrop clicks/touch and drag guards, 110ms opacity, guide/Settings/JSON, dirty confirms, nested Escape/Tab, focus, reduced motion, no writes')
} finally {
  if(socket?.readyState===1) await send('Browser.close').catch(() => {})
  socket?.close()
  if(child.exitCode===null) child.kill()
  server.closeAllConnections(); server.close()
  await Promise.race([exited,wait(1500)])
  const real=await fs.realpath(profile).catch(()=>'')
  if(real && path.dirname(real)===tmp && /^ozl-modal-smoke-[a-z0-9]+$/i.test(path.basename(real))) {
    await fs.rm(real, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }).catch(() => {})
  }
}
