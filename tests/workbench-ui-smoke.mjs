// Offline browser regression. Run: node tests/workbench-ui-smoke.mjs <isolated-vite-dist> [screenshot-folder]
// Only a private mock HTTP origin is used. Mutating requests are rejected and fail the test.
import assert from 'node:assert/strict'
import { verifyAppearance } from './workbench-themes.mjs'
import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import { createServer } from 'node:http'
import os from 'node:os'
import path from 'node:path'

if (!process.argv[2]) throw Error('Pass an isolated Vite dist folder')
const dist = await fs.realpath(process.argv[2])
const screenshots = process.argv[3] ? path.resolve(process.argv[3]) : null
if (screenshots) await fs.mkdir(screenshots, { recursive: true })
const template = JSON.parse(await fs.readFile(new URL('./installed-060-status.json', import.meta.url), 'utf8'))
const config = {
  host: 'fixture.invalid', user: 'fixture', sshPort: 22, localPort: 17801, remotePort: 17802,
  consoleEnabled: false, localConsolePort: 27801, remoteConsolePort: 27802,
  webAddress: '127.0.0.1:17800', connectTimeoutSec: 8, keepAliveSec: 15, keepAliveCount: 3,
}
const status = {
  ...template, running: false, decksAgeMs: 0, deckError: '',
  audio: { ...template.audio, available: true, state: 'ok', ageMs: 0, dbFS: -14.7, level: 0.72, bass: 0.42, mid: 0.31, high: 0.22, hit: 0.08, source: 'QA' },
  decks: template.decks.map((deck, i) => ({ ...deck, source: 'USB ' + (i + 1), sourceId: 'test:' + i, playing: !i, positionMs: 70240, currentBpm: 136 + i, stale: false })),
  system: { ...template.system, ageMs: 0, model: 'Demo controller' },
}
const mime = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.woff': 'font/woff', '.woff2': 'font/woff2' }
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const writes = []
let held = true
let connectionReads = 0
const server = createServer(async (req, res) => {
  const route = new URL(req.url, 'http://127.0.0.1').pathname
  const send = (type, value, code = 200) => { res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' }); res.end(value) }
  const json = value => send('application/json', JSON.stringify(value))
  try {
    if (req.method !== 'GET') { writes.push(route); return send('text/plain', 'Offline mock is read-only', 405) }
    if (route === '/api/status') {
      while (held && !req.destroyed) await wait(20)
      return json(status)
    }
    if (route === '/api/info') return json({ version: 'local QA' })
    if (route === '/api/profiles') return json([])
    if (route === '/api/connection') { connectionReads++; return json({ config, active: config, connected: true, configPath: 'test/connection.json' }) }
    const rel = route === '/' ? 'index.html' : /^\/assets\/[A-Za-z0-9_.-]+$/.test(route) ? route.slice(1) : null
    if (!rel) return send('text/plain', '', 404)
    const file = await fs.realpath(path.join(dist, rel))
    if (path.dirname(file) !== dist && path.dirname(file) !== path.join(dist, 'assets')) return send('text/plain', '', 404)
    return send(mime[path.extname(file)] || 'application/octet-stream', await fs.readFile(file))
  } catch { if (!res.headersSent) send('text/plain', '', 500) }
})
await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
const origin = 'http://127.0.0.1:' + server.address().port
const tmp = await fs.realpath(os.tmpdir())
const profile = await fs.mkdtemp(path.join(tmp, 'ozl-workbench-'))
const exe = path.join(process.env['ProgramFiles(x86)'] || 'C:/Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe')
const browser = spawn(exe, [
  '--headless', '--disable-gpu', '--disable-extensions', '--disable-sync', '--disable-background-networking',
  '--disable-component-update', '--no-first-run', '--no-default-browser-check',
  '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank',
], { windowsHide: true, stdio: 'ignore' })
const errors = []
browser.on('error', e => errors.push(e.message))
const exited = new Promise(resolve => browser.once('exit', resolve))
const pending = new Map()
let id = 0, ws
async function until(check, title) {
  for (let i = 0; i < 100; i++) { const value = await check(); if (value) return value; await wait(50) }
  throw Error('Timed out: ' + title)
}
function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const key = ++id
    const timer = setTimeout(() => { pending.delete(key); reject(Error('CDP timeout: ' + method)) }, 8000)
    pending.set(key, msg => { clearTimeout(timer); msg.error ? reject(Error(msg.error.message)) : resolve(msg.result) })
    ws.send(JSON.stringify({ id: key, method, params }))
  })
}
async function js(expression) {
  const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text)
  return result.result.value
}
const $ = selector => 'document.querySelector(' + JSON.stringify(selector) + ')'
const click = selector => js($(selector) + '.click()')
const exists = selector => until(() => js('!!' + $(selector)), selector)
const key = async name => {
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code: name })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code: name })
}
const viewport = (width, height) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
async function railTooltip(label, snapshot) {
  const button = '.rail__btn[aria-label="' + label + '"]'
  await exists(button)
  const point = await js(`(() => {const r=${$(button)}.getBoundingClientRect(); return { x:r.x+r.width/2,y:r.y+r.height/2 }})()`)
  await send('Input.dispatchMouseEvent', { type:'mouseMoved', ...point })
  const tip = '.tippy-box[data-theme~="ozl-rail"][data-state="visible"]'
  const style = await until(() => js(`(() => {
    const label = ${JSON.stringify(label)};
    const node = [...document.querySelectorAll(${JSON.stringify(tip)})].find(n=>n.innerText.trim()===label);
    if(!node)return null;
    const css = getComputedStyle(node);
    return { border:css.borderTopWidth,radius:parseFloat(css.borderRadius),background:css.backgroundColor,color:css.color };
  })()`), 'rail tooltip ' + label)
  assert.equal(style.border,'0px')
  assert.equal(style.radius,6)
  assert.notEqual(style.background,'rgba(0, 0, 0, 0)')
  assert.notEqual(style.background,style.color)
  await screenshot(snapshot)
  await send('Input.dispatchMouseEvent', {type:'mouseMoved', x:94, y:185})
  await key('Tab')
  await js($(button)+'.focus()')
  assert(await js(`(() => { const b=${$(button)}; return b.matches(':focus-visible') &&
    parseFloat(getComputedStyle(b).outlineWidth)>=2 })()`))
  await js($(button)+'.blur()')
}
const screenshot = async name => {
  if (!screenshots) return
  await js("document.fonts.ready.then(() => true)")
  await wait(250)
  const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  await fs.writeFile(path.join(screenshots, name + '.png'), Buffer.from(shot.data, 'base64'))
}
try {
  const port = await until(async () => {
    try { return (await fs.readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).split(/\r?\n/)[0] } catch { return null }
  }, 'Edge')
  const pages = await fetch('http://127.0.0.1:' + port + '/json/list').then(res => res.json())
  ws = new WebSocket(pages.find(page => page.type === 'page').webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject })
  ws.onmessage = event => {
    const msg = JSON.parse(event.data)
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id) }
    if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.text)
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'warning') {
      const text = msg.params.args.map(x => x.value || '').join(' ')
      if (/Not found|Missing required prop/.test(text)) errors.push(text)
    }
  }
  await send('Page.enable'); await send('Runtime.enable')
  await send('Network.enable')
  await send('Network.setBlockedURLs', { urls: ['https://*', 'http://*.invalid/*'] })
  await viewport(1366, 768)
  await send('Page.navigate', { url: origin })
  await exists('.studio-deck__skeleton')
  assert.equal(await js("document.querySelectorAll('.deck[aria-busy=true]').length"), 2)
  held = false
  await exists('.studio-deck__metrics')
  assert.equal(await js("document.querySelector('.studio-deck__tempo dd').innerText.trim()"), '136.0 BPM')
  assert(await js($(".ameters__track") + '.offsetWidth < 850'))
  await screenshot('overview')
  await railTooltip('Engine OS','rail-tooltip-dark')
  await click('.rail__btn[aria-label="Настройки"]')
  await exists('.settings-workbench')
  assert.equal(await js("document.querySelectorAll('.settings__nav [role=tab]').length"), 6)
  await verifyAppearance({ js, click, key, until, exists, send, screenshot })
  await js("Array.from(document.querySelectorAll('.studio-themes__option')).find(b=>b.innerText.trim()==='Светлая').click()")
  await until(() => js("document.documentElement.dataset.theme === 'light'"), 'light theme')
  await screenshot('settings-light')
  await js($('#studio-setting-appearance') + '.focus()'); await key('ArrowDown')
  assert.equal(await js('document.activeElement.id'), 'studio-setting-effects')
  assert(await js("Array.from(document.querySelectorAll('[role=tabpanel] [role=switch]')).every(i=>i.getAttribute('aria-label'))"))
  await click('#studio-setting-connection'); await exists('#conn-host')
  assert(await js("[...document.querySelectorAll('.settings__content .settings-group,.settings__content .conn-grid')].every(el=>getComputedStyle(el).borderTopWidth==='0px')"))
  await screenshot('settings-connection')
  await js($('#conn-host') + ".value='draft.invalid';" + $('#conn-host') + ".dispatchEvent(new Event('input',{bubbles:true}))")
  await click('#studio-setting-shortcuts')
  await click('#studio-setting-connection')
  assert.equal(await js($('#conn-host') + '.value'), 'draft.invalid')
  assert.equal(connectionReads, 1)
  await js($('#conn-host') + ".value='fixture.invalid';" + $('#conn-host') + ".dispatchEvent(new Event('input',{bubbles:true}))")
  await click('#studio-setting-lights')
  assert(await js($('.settings-workbench__apply .ui-button') + '.disabled'))
  await screenshot('settings-lights')
  await click('#studio-setting-about')
  await exists('.settings-workbench__about')
  await screenshot('settings-about')
  await click('#studio-setting-appearance')
  await viewport(375, 667)
  assert(await js("(()=>{const r=document.querySelector('.settings-workbench').getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&Array.from(document.querySelectorAll('.settings__nav-btn')).every(b=>b.offsetWidth>0)})()"))
  await screenshot('settings-narrow')
  await click('#studio-setting-connection')
  assert(await js("(()=>{const f=document.querySelector('#conn-host'),p=document.querySelector('#studio-settings-content');return f.getBoundingClientRect().right<=p.getBoundingClientRect().right&&p.scrollWidth<=p.clientWidth+1})()"))
  await click('.conn-grid__advanced')
  await exists('#conn-local-port')
  assert(await js("getComputedStyle(document.querySelector('.conn-grid__advanced')).borderTopWidth==='0px'"))
  await screenshot('settings-connection-narrow')
  await key('Escape'); await until(() => js('!' + $('.settings-workbench')), 'settings closed')
  await viewport(1366, 768)
  await js($('[data-menu="view"]') + '.focus()'); await key('ArrowDown')
  await exists('.studio-menu')
  assert.equal(await js("document.activeElement.getAttribute('role')"), 'menuitemradio')
  assert.equal(await js("document.querySelectorAll('.studio-menu [role=menuitemradio]').length"), 9)
  assert(await js("[...document.querySelectorAll('.studio-menu [role=menuitemradio]')].some(item => item.innerText.includes('Ручной DMX'))"))
  assert.equal(await js("document.querySelectorAll('.studio-menu [role=menuitemcheckbox]').length"), 4)
  assert(await js("[...document.querySelectorAll('.menu__trigger')].every(b=>{const s=getComputedStyle(b);return s.borderTopWidth==='0px'&&parseFloat(s.borderRadius)>=8})"))
  assert(await js("getComputedStyle(document.querySelector('.rail')).borderRightWidth==='0px'"))
  assert(await js("getComputedStyle(document.querySelector('.show-toolbar__play')).color !== getComputedStyle(document.querySelector('.show-toolbar__blackout')).color"))
  assert(await js("parseFloat(getComputedStyle(document.querySelector('.rail [aria-current=page]')).borderRadius)>=9"))
  await screenshot('view-menu')
  await key('ArrowDown'); assert.equal(await js('document.activeElement.innerText.trim()'), 'Engine OS')
  await key('Escape'); assert.equal(await js("document.activeElement.getAttribute('data-menu')"), 'view')
  // Real browser default activation from CDP needs the platform key codes.
  const guideKey = async (name, vk) => {
    const params = { key: name, code: name, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk }
    const input = name === 'Enter' ? { type: 'keyDown', text: '\r', unmodifiedText: '\r' } : { type: 'rawKeyDown' }
    await send('Input.dispatchKeyEvent', { ...params, ...input })
    await send('Input.dispatchKeyEvent', { ...params, type: 'keyUp' })
  }
  // The guide must not apply even a pending draft through a background shortcut.
  await click('.rail__btn[aria-label="Пульт"]')
  await exists('.studio-console')
  await js("const g=document.querySelector('input[aria-label=\"Синий\"]');g.value=g.value==='136'?'135':'136';g.dispatchEvent(new Event('input',{bubbles:true}))")
  await until(() => js("!document.querySelector('.show-toolbar button').disabled"), 'editable fixture draft')
  await js($('[data-menu="help"]') + '.focus()')
  await key('ArrowDown')
  await exists('.studio-menu')
  assert.equal(await js('document.activeElement.textContent.trim()'), 'Руководство по студии')
  await guideKey('Enter', 13)
  await exists('.studio-guide')
  assert.equal(await js("document.querySelectorAll('.studio-guide__link').length"), 6)
  assert(await js("!document.querySelector('.studio-guide__article').innerText.includes('guide.topics')"))
  await until(() => js("document.activeElement.id==='studio-guide-search'"), 'guide search autofocus')
  const guideTree = await send('Accessibility.getFullAXTree')
  assert(guideTree.nodes.some(n => n.role?.value === 'dialog' && n.name?.value === 'Руководство по студии'))
  assert(guideTree.nodes.some(n => n.role?.value === 'searchbox' && n.name?.value === 'Поиск по справке'))
  assert(await js("parseInt(getComputedStyle(document.querySelector('#studio-guide-search')).paddingInlineStart,10)>=26"))
  await js($('.studio-guide__content') + '.focus()')
  await guideKey('Tab', 9)
  assert.equal(await js("document.activeElement.getAttribute('aria-label')"), 'Закрыть руководство')
  await js("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'s',ctrlKey:true,bubbles:true,cancelable:true}))")
  await wait(170)
  assert.deepEqual(writes, [], 'Help must not apply a draft through Ctrl+S')
  assert(await js("!document.querySelector('.show-toolbar button').disabled"), 'draft remains pending')
  const searchGuide = value => js($('#studio-guide-search') + '.value=' + JSON.stringify(value) + ';' + $('#studio-guide-search') + ".dispatchEvent(new Event('input',{bubbles:true}))")
  await searchGuide('гибрид')
  await exists('.studio-guide__link[data-topic="audio"]')
  await searchGuide('qxxzzqq')
  await exists('.studio-guide__empty')
  await js($('.studio-guide__empty button') + '.focus()')
  await guideKey('Enter', 13)
  await exists('.studio-guide__steps')
  assert.equal(await js('document.activeElement.id'), 'studio-guide-search')
  await screenshot('guide')
  await viewport(375, 667)
  await js($('.studio-guide__link[data-topic="fixtures"]') + '.focus()')
  await guideKey('Enter', 13)
  await until(() => js("document.querySelector('.studio-guide__article')?.innerText.includes('A016')"), 'fixture help')
  assert.equal(await js($('.studio-guide__link[data-topic="fixtures"]') + ".getAttribute('aria-current')"), 'page')
  assert(await js(`(()=>{const guide=document.querySelector('.studio-guide');return guide.scrollWidth<=guide.clientWidth&&[...guide.querySelectorAll('.studio-guide__link')].every(b=>{const r=b.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.height>=44})})()`))
  await screenshot('guide-narrow')
  await key('Escape'); await until(() => js('!' + $('.studio-guide')), 'guide closed')
  assert.equal(await js("document.activeElement.getAttribute('data-menu')"), 'help')
  await viewport(1366, 768)
  await click('.rail__btn[aria-label="Пульт"]'); await exists('.studio-console')
  assert(await js("Array.from(document.querySelectorAll('.studio-console input[type=range]')).every(i=>i.hasAttribute('aria-label'))"))
  await js("const blue=document.querySelector('input[aria-label=\"Синий\"]');blue.value='137';blue.dispatchEvent(new Event('input',{bubbles:true}))")
  assert.equal(await js("document.querySelector('input[aria-label=\"Синий\"]').closest('.field-row').querySelector('.field-row__value').textContent.trim()"), '137')
  assert(await js($('.smoke-btn') + '.disabled'))
  await screenshot('console')
  await click('.rail__btn[aria-label="Приборы"]'); await exists('.studio-fixtures')
  assert.deepEqual(await js("Array.from(document.querySelectorAll('.studio-fixtures__channels')).map(e=>e.innerText)"), ['001…015', '016…033'])
  await click('.studio-fixtures__select')
  await exists('.inspector')
  assert.equal(await js($('.studio-fixtures__select') + ".getAttribute('aria-pressed')"), 'true')
  assert.equal(await js($('#fixture-new-profile') + '.innerText.trim()'), 'Выберите профиль')
  assert(await js("['.studio-fixtures__patch','.studio-fixtures .table-wrap'].every(sel=>getComputedStyle(document.querySelector(sel)).borderTopWidth==='0px')"))
  assert(await js("getComputedStyle(document.querySelector('.studio-fixtures__new')).borderLeftWidth==='0px'"))
  await js("Array.from(document.querySelectorAll('.tree__item')).find(el=>el.textContent.includes('BEKBOES')).click()")
  await exists('#studio-inspector-motion')
  assert.equal(await js($('#studio-fixture-name') + '.textContent.trim()'), 'BEKBOES DW-8BLL 18CH')
  assert.equal(await js($('.studio-inspector__address') + '.textContent.trim()'), 'U1/A016')
  assert.equal(await js($('#studio-inspector-motion') + '.checked'), false)
  assert(await js("document.querySelector('#studio-inspector-motor-note').textContent.includes('физической проверки')"))
  assert(await js("document.querySelector('.studio-inspector').getBoundingClientRect().left>=document.querySelector('.studio-fixtures__patch').getBoundingClientRect().right"))
  await screenshot('fixtures')
  await click('.rail__btn[aria-label="Настройки"]'); await exists('.settings-workbench')
  await click('.studio-themes__option:has([data-theme="engine-dj"])')
  await key('Escape'); await until(() => js('!' + $('.settings-workbench')), 'settings closed with Engine DJ')
  await screenshot('fixtures-engine-dj')
  await click('.rail__btn[aria-label="Настройки"]'); await exists('.settings-workbench')
  await click('.studio-themes__option:has([data-theme="light"])')
  await key('Escape'); await until(() => js('!' + $('.settings-workbench')), 'settings closed with Light')
  await railTooltip('Выходы','rail-tooltip-light')
  await viewport(375, 667)
  assert(await js("document.querySelector('.studio-inspector').getBoundingClientRect().top >= document.querySelector('.studio-fixtures__patch').getBoundingClientRect().bottom"))
  const inspectorWidths = await js(`(() => {
    const right = selector => document.querySelector(selector).getBoundingClientRect().right
    const field = document.querySelector('#studio-inspector-y')
    const ancestry = []
    for (let node = field; node && node.closest('.studio-inspector'); node = node.parentElement) {
      const bounds = node.getBoundingClientRect(), css = getComputedStyle(node)
      ancestry.push([node.className, bounds.x, bounds.width, css.gridTemplateColumns, css.minWidth, css.width])
    }
    return { window: innerWidth, panel: right('.studio-fixtures'), inspector: right('.studio-inspector'), field: right('#studio-inspector-y'), ancestry }
  })()`)
  assert(inspectorWidths.field <= inspectorWidths.window, 'Inspector clips X/Y: ' + JSON.stringify(inspectorWidths))
  await js("document.querySelector('.main__body').scrollTop = document.querySelector('.main__body').scrollHeight")
  await screenshot('fixture-inspector-narrow')
  await js("document.querySelector('.main__body').scrollTop=0")
  assert(await js("(()=>{const table=document.querySelector('.studio-fixtures .table-wrap');const body=document.querySelector('.main__body');table.scrollLeft=160;return table.scrollLeft>0&&body.scrollWidth===body.clientWidth})()"))
  assert(await js("[...document.querySelectorAll('.studio-fixtures .add-form input,.studio-fixtures .add-form button')].every(b=>b.getBoundingClientRect().right<=innerWidth)"))
  await screenshot('fixtures-narrow')
  await viewport(1366, 768)
  await click('.rail__btn[aria-label="Звук"]'); await exists('.studio-audio')
  await click('.studio-audio__jump a[href="#audio-levels"]')
  assert.equal(await js('document.activeElement.id'), 'audio-levels')
  assert(await js("Math.abs(document.querySelector('.menubar').getBoundingClientRect().top) < 1"))
  await click('.studio-audio__jump a[href="#audio-input"]')
  await js("document.querySelector('.main__body').scrollTop=0")
  await screenshot('audio')
  await click('.rail__btn[aria-label="Настройки"]'); await exists('.settings-workbench')
  await click('.settings-workbench [aria-label="Язык"]')
  await js("Array.from(document.querySelectorAll('.ui-select-menu [role=option]')).find(e=>e.innerText==='English').click()")
  await until(() => js($('.settings-workbench__heading h3') + ".innerText==='Appearance'"), 'English')
  assert.equal(await js($('#studio-setting-connection') + '.textContent.trim()'), 'Connection')
  await key('Escape'); await until(() => js('!' + $('.settings-workbench')), 'settings closed after locale')
  await click('[data-menu="help"]')
  await js("Array.from(document.querySelectorAll('.studio-menu button')).find(b=>b.innerText.trim()==='Studio guide').click()")
  await exists('.studio-guide')
  assert.equal(await js("document.querySelectorAll('.studio-guide__link').length"), 6)
  assert(await js("!document.querySelector('.studio-guide__article').innerText.includes('guide.topics')"))
  assert.deepEqual(errors, []); assert.deepEqual(writes, [])
  console.log('PASS: 2 decks, 6 settings tabs / 11 themes, contrast, RU+EN, live draft retention, narrow/desktop, 8 pages and 4 layout menu actions, keyboard focus, 4 panels, RU+EN guide + search/reset/keyboard/mobile, no writes')
} finally {
  held = false
  if (ws?.readyState === 1) await send('Browser.close').catch(() => {})
  ws?.close(); browser.kill(); server.closeAllConnections(); server.close()
  await Promise.race([exited, wait(1200)])
  const real = await fs.realpath(profile).catch(() => '')
  if (real && path.dirname(real) === tmp && /^ozl-workbench-[a-z0-9]+$/i.test(path.basename(real))) {
    await fs.rm(real, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }).catch(() => {})
  }
}
