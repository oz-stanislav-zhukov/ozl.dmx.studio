// Built Vite app + isolated fake helper. Only GET is allowed. No controller or outside network.
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { defaultConfig } from '../web/src/services/defaults.ts'

const dist = await fs.realpath(process.argv[2] || new URL('../web/dist', import.meta.url))
const tmp = await fs.realpath(os.tmpdir())
const profileDir = await fs.mkdtemp(path.join(tmp, 'ozl-head-cdp-'))
const profile = 'BEKBOES DW-8BLL 18CH'
const spider = 'LED Mini Spider 15CH Show'
const expected = {
  [profile]: ['pan','tilt','zero','zero','panelPan','panelTilt','intensity','zero','red','green','blue','white',
    'laserRed1','laserRed2','laserGreen1','laserGreen2','yellowStrobe','zero'],
  [spider]: ['pan','tilt','intensity','zero','led1','led2','led3','led4','led5','led6','led7','led8','zero','zero','zero'],
}
const config = {
  ...defaultConfig(), studioAuto: true,
  patch: [{ profile: spider, universe: 1, address: 1 }, { profile, universe: 1, address: 16, motionEnabled:false }],
  customProfiles: Object.fromEntries(Object.entries(expected).map(([name, sources]) =>
    [name, { name, version: 1, channels: sources.map(source => ({ source, label: source })) }])),
}
const frame = Array(512).fill(0)
frame[15] = 130
frame[16] = 140
frame[23] = 45
frame[27] = 143 // A reported raw byte must never be a preview optical cue or editable value.
const originalConfig = JSON.stringify(config)
const originalFrame = JSON.stringify(frame)
const writes = [], outside = [], errors = [], reads = new Set()
const fixtureKey = { profile, universe:1, address:16 }
const lease = '0123456789abcdef'.repeat(2), owner = '1023456789abcdef'.repeat(2)
const revision = 'virtual-head-qa'
let running = true, linked = true, eligible = false, automatic = false, manual = false, count = 0
function statusBody() {
  return { config, running, patchRevision:revision, capabilities:{ fixtureManual:1, motorParking:1, customProfiles:1 },
    profiles:expected, frames:{'1':frame}, error:'', fixtureManualV1:{isolatedLightBytes:true,directHeadManual:1,directHeadAuto:1,
      manualDevicePosition:1, fixtures:[{id:'1:16',fixture:fixtureKey,mode:manual?'manual':'music',...(manual?{leaseOwnerId:owner,remainingMs:19000}:{}),
        autoHead:{eligible,enabled:automatic}, devicePosition:{capture:running,active:manual,ready:manual,ranges:{pan:{min:92,max:164},tilt:{min:77,max:180}}}, allowed:{capture:!manual,release:manual,write:manual,motion:true},
        values:{pan:130,tilt:140,intensity:45},ranges:{pan:{min:90,max:166},tilt:{min:75,max:182},intensity:{min:0,max:180}}}]}}
}
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css':'text/css', '.woff2':'font/woff2', '.woff':'font/woff' }
const server = createServer(async (req, res) => {
  const { pathname: route } = new URL(req.url, 'http://127.0.0.1')
  const json = (obj, code = 200) => res.writeHead(code, { 'Content-Type':'application/json', 'Cache-Control':'no-store' }).end(JSON.stringify(obj))
  if (req.method === 'POST' && route === '/api/action') {
    let raw = ''
    for await (const buf of req) raw += buf
    const cmd = JSON.parse(raw)
    writes.push(cmd)
    if (cmd.action !== 'fixture-manual' || cmd.patchRevision !== revision ||
        JSON.stringify(Object.entries(cmd.fixture || {}).sort()) !== JSON.stringify(Object.entries(fixtureKey).sort()) ||
        !running || !linked || Object.hasOwn(cmd,'values')) return json({ error:'invalid test scope' },400)
    const ack = { applied:true,fixture:fixtureKey,patchRevision:revision,mode:'music' }
    switch (cmd.op) {
      case 'takeover': manual=true; return json({...ack,mode:'manual',leaseToken:lease,leaseOwnerId:owner,leaseMs:20000})
      case 'release': if (!manual || cmd.leaseToken!==lease) return json({error:'not owner'},400)
        manual=false; return json(ack)
      case 'auto': if (manual || !eligible || Object.hasOwn(cmd,'leaseToken')) return json({error:'unsafe auto'},400)
        automatic=true; return json(ack)
      default: return json({error:'unrelated action'},400)
    }
  }
  if (req.method !== 'GET' || req.headers.authorization || +req.headers['content-length'] > 0) {
    return json({error:'Test host accepts only scoped fake operations'},405)
  }
  if (route.startsWith('/api/')) reads.add(route)
  if (route === '/api/status') {
    count++
    return linked ? json(statusBody()) : json({error:'offline'},503)
  }
  if (route === '/api/profiles') return json([])
  if (route === '/api/info') return json({ version:'isolated-test', sshHost:'fixture.invalid' })
  if (route === '/api/connection') return json({ connected:linked })
  if (route.startsWith('/api/')) return json({ error:'Unavailable on stub' }, 404)
  const rel = route === '/' ? 'index.html' : /^\/assets\/[A-Za-z0-9_.-]+$/.test(route) ? route.slice(1) : ''
  if (!rel) return res.writeHead(404).end()
  try {
    const entry = await fs.realpath(path.join(dist, rel))
    if (!entry.startsWith(dist + path.sep)) return res.writeHead(403).end()
    res.writeHead(200, { 'Content-Type':mime[path.extname(entry)] || 'application/octet-stream' }).end(await fs.readFile(entry))
  } catch { res.writeHead(404).end() }
})
await new Promise((resolve, reject) => { server.on('error', reject); server.listen(0, '127.0.0.1', resolve) })
const origin = 'http://127.0.0.1:' + server.address().port
const edge = process.env.EDGE_PATH || path.join(process.env['ProgramFiles(x86)'] ||
  'C:/Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe')
const child = spawn(edge, [
  '--headless','--disable-gpu','--disable-background-networking','--disable-component-update',
  '--disable-sync','--disable-extensions','--no-first-run','--no-proxy-server',
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1',
  '--remote-debugging-address=127.0.0.1','--remote-debugging-port=0','--user-data-dir='+profileDir,'about:blank',
], { windowsHide:true, stdio:'ignore' })
const exited = new Promise(resolve => { child.on('error', resolve); child.on('exit', resolve) })
child.on('error', e => errors.push(e.message))
let socket, serial = 0
const pending = new Map()
function call(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++serial, timeout = setTimeout(() => { pending.delete(id); reject(Error('CDP '+method)) }, 7000)
    pending.set(id, result => { clearTimeout(timeout); result.error ? reject(Error(result.error.message)) : resolve(result.result) })
    socket.send(JSON.stringify({ id, method, params }))
  })
}
async function js(expression) {
  const r = await call('Runtime.evaluate', { expression, returnByValue:true, awaitPromise:true })
  if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
  return r.result.value
}
async function until(check, why) {
  for (let end = Date.now() + 8500; Date.now() < end; ) {
    const result = await check()
    if (result) return result
    await pause(25)
  }
  const summary = await js('document.body?.innerText.slice(0, 400)').catch(() => '')
  throw Error('Timeout: ' + why + ' / ' + summary)
}
const elem = selector => 'document.querySelector(' + JSON.stringify(selector) + ')'
const show = selector => until(() => js('!!' + elem(selector)), selector)
async function click(selector) {
  await show(selector)
  const point = await js('(() => {const e=' + elem(selector) +
    ';e.scrollIntoView({block:"center"}); const r=e.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}})()')
  await call('Input.dispatchMouseEvent', { type:'mousePressed', ...point, button:'left', buttons:1, clickCount:1 })
  await call('Input.dispatchMouseEvent', { type:'mouseReleased', ...point, button:'left', buttons:0, clickCount:1 })
}
const row = i => '[data-preview-slot="' + i + '"]'
const fixture = i => '.manual-fixtures__item:nth-child(' + i + ')'
const preview = '[data-dmx-preview]'
const modes = mode => '[data-preview-mode="' + mode + '"]'
const source = view => '[data-optics-mode="' + view + '"]'
const signal = label => '[data-optic-mode="' + label + '"]'
const active = () => js('Array.from(document.querySelectorAll("[data-optic-cue]:not([data-optic-cue=rest])")).map(n=>[n.dataset.opticLane,n.dataset.opticCue])')
const store = () => js('JSON.stringify(Object.keys(localStorage).sort().map(k=>[k,localStorage.getItem(k)]))')
const verifyNoCue = async () => assert.deepEqual(await active(), [], 'unexpected optical highlight')
async function polls(n=2) {
  const end = count + n
  await until(() => count >= end, 'helper polls')
  await pause(60)
}
async function shot(name) {
  if (!process.argv[3]) return
  const data = await call('Page.captureScreenshot', { format:'png', captureBeyondViewport:false })
  await fs.mkdir(process.argv[3], { recursive:true })
  await fs.writeFile(path.join(process.argv[3], name), Buffer.from(data.data, 'base64'))
}
try {
  const port = await until(async () => { try { return (await fs.readFile(path.join(profileDir,'DevToolsActivePort'),'utf8')).split(/\r?\n/)[0] } catch { return '' } }, 'Edge listening')
  const pages = await fetch('http://127.0.0.1:' + port + '/json/list').then(r => r.json())
  socket = new WebSocket(pages.find(item => item.type === 'page').webSocketDebuggerUrl)
  await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject})
  socket.onmessage = e => {
    const m = JSON.parse(e.data)
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id) }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text)
    if (m.method === 'Network.requestWillBeSent' && !m.params.request.url.startsWith(origin + '/')) outside.push(m.params.request.url)
  }
  await call('Page.enable')
  await call('Runtime.enable')
  await call('Network.enable')
  await call('Network.setBlockedURLs', { urls:['https://*', 'file://*', 'http://*.invalid/*'] })
  await call('Emulation.setDeviceMetricsOverride', { width:1390,height:920,deviceScaleFactor:1,mobile:false })
  await call('Page.addScriptToEvaluateOnNewDocument', { source:
    'if(location.origin===' + JSON.stringify(origin) + '){localStorage.setItem("ozldmx.appearance.migrated","0.5.2-ny27");'
    + 'localStorage.setItem("ozldmx.appearance",JSON.stringify({lang:"en",theme:"engine-dj"}));}' })
  await call('Page.navigate', { url:origin+'/' })
  await click('.rail__btn[aria-label="Manual DMX"], .rail__btn[aria-label="Ручной DMX"]')
  await click(fixture(2))
  const motor = '[data-op="head-auto"]'
  const manualButton = '[data-op="takeover"]'
  const autoButton = '[data-op="release"]'
  const disabled = button => js(elem(button) + '?.disabled === true')
  await show(motor)
  assert.match(await js(elem('.fixture-control-mode__head-scope')+'.textContent'),/A016\/A017/)
  assert.equal(await disabled(motor),true)
  assert.equal(await disabled(autoButton),true)
  await verifyNoCue()
  eligible=true
  await until(async()=>!(await disabled(motor)), 'confirmed target is eligible')
  assert.equal(await disabled(autoButton),true,'already Auto must not secretly become an unpark button')
  await click(manualButton)
  await until(async()=>!(await disabled(autoButton)), 'our manual lease')
  assert.equal(await disabled(motor),true,'no combined lease release and head start')
  await click(autoButton)
  await until(async()=>!(await disabled(motor)), 'manual lease was released')
  assert.deepEqual(writes.map(w=>w.op),['takeover','release'])
  await js(elem(motor)+'.click()')
  await polls(2)
  assert.equal(writes.length,2,'synthetic click must not send a motor request')
  await click(motor)
  await show(motor+'[aria-pressed="true"]')
  assert.deepEqual(writes.map(w=>w.op),['takeover','release','auto'])
  assert.deepEqual(Object.keys(writes[2]).sort(),['action','fixture','op','patchRevision'])
  await call('Emulation.setDeviceMetricsOverride',{width:390,height:820,mobile:true,deviceScaleFactor:1})
  assert(await js('[...document.querySelectorAll(".fixture-control-mode__head")].every(e=>e.scrollWidth <= e.clientWidth+1)'))
  await shot('head-auto-390.png')
  await click(manualButton)
  await show(motor+'[aria-pressed="false"][disabled]')
  assert.deepEqual(writes.map(w=>w.op),['takeover','release','auto','takeover'])
  running=false
  await until(()=>js('!'+elem(motor)),'stop removes motor control')
  assert.deepEqual(writes.map(w=>w.op),['takeover','release','auto','takeover'])
  assert.equal(JSON.stringify(config),originalConfig)
  assert.deepEqual(outside,[])
  assert.deepEqual(errors,[])
  console.log('PASS production UI: release never arms a head; only the separate trusted A016/A017 control sends scoped auto; unknown/current Manual/stopped closed; no patches, values, outputs or outside requests.')
} finally {
  if (socket?.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify({ id: ++serial, method: 'Browser.close' }))
  }
  await Promise.race([exited, pause(600)])
  socket?.close()
  if (child.exitCode === null && child.signalCode === null) child.kill()
  child.unref()
  const closed = new Promise(resolve => server.close(resolve))
  server.closeAllConnections()
  await Promise.race([closed, pause(600)])
  const resolved = await fs.realpath(profileDir).catch(() => '')
  if (resolved && path.dirname(resolved) === tmp && /^ozl-head-cdp-[a-z0-9]+$/i.test(path.basename(resolved))) {
    await fs.rm(resolved, { recursive:true, force:true, maxRetries:4, retryDelay:150 }).catch(() => {})
  }
}
