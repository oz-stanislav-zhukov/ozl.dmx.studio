// Production Studio Monitor stage via Edge/CDP against isolated helper fixtures.
// Usage: node tests/monitor-layout-ui-smoke.mjs <isolated Vite dist> [screens dir]
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { defaultConfig } from '../web/src/services/defaults.ts'

if(!process.argv[2])throw Error('Pass an isolated production Vite outDir')
const dist=await fs.realpath(process.argv[2])
const tmp=await fs.realpath(os.tmpdir())
const profile=await fs.mkdtemp(path.join(tmp,'ozl-stage-layout-'))
const config = { ...defaultConfig(), patch: [
  { profile: 'LED Par', universe: 1, address: 1, name: 'Spider', x: .22, y: .36 },
  { profile: 'LED Bar', universe: 1, address: 16, name: 'BEKBOES', x: .68, y: .62, motionEnabled: false },
] }
const original = structuredClone(config)
const recordedSlot = 143
const mime = { '.html': 'text/html;charset=utf-8', '.js': 'text/javascript;charset=utf-8', '.css': 'text/css;charset=utf-8', '.woff': 'font/woff', '.woff2': 'font/woff2' }
let connected = true, running = false, revision = null, gen = 0, route = 'a', statusReads = 0, connectionReads = 0
let connectionGate = null
const requested = [], outside = [], errors = []
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1')
  const routePath = url.pathname
  function json(value, code = 200) {
    if (!res.destroyed) res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(value))
  }
  if (req.method !== 'GET' || +req.headers['content-length'] > 0 || req.headers.authorization || url.search && routePath.startsWith('/api/')) {
    requested.push([req.method, routePath])
    return json({ error: 'No write or authenticated call is allowed' }, 405)
  }
  if (routePath === '/api/status') {
    statusReads++
    return connected ? json({
      config, running, patchRevision: revision, fixturePositionRevision: revision ? revision + '.' + gen.toString(36) : undefined,
      capabilities: { fixturePosition: 1 },
      profiles: { 'LED Par': ['dimmer', 'red', 'green', 'blue'], 'LED Bar': ['dimmer', 'red', 'green', 'blue', 'strobe'],
        'Alternate': ['dimmer', 'red', 'green', 'blue', 'strobe'] },
      frames: { '1': Array.from({ length: 512 }, (_, i) => i === 15 ? recordedSlot : 0) },
    }) : json({ error: 'fixture mock offline' }, 503)
  }
  if (routePath === '/api/connection') {
    connectionReads++
    const active = { host: 'desk-' + route + '.fixture.invalid', user: 'engine', sshPort: 2200, remotePort: 17834 }
    if (connectionGate) await connectionGate
    return json({ connected, active, config: { ...active, host: 'not-applied.fixture.invalid' } })
  }
  if (routePath === '/api/info') return json({ version: 'stage-view-test' })
  if (routePath === '/api/profiles') return json([])
  if (routePath.startsWith('/api/')) { outside.push([req.method, routePath]); return json({ error: 'blocked' }, 404) }
  const relative = routePath === '/' ? 'index.html' : /^\/assets\/[A-Za-z0-9_.-]+$/.test(routePath) ? routePath.slice(1) : null
  if (!relative) return res.writeHead(404).end()
  try {
    const file = await fs.realpath(path.join(dist, relative))
    if (!file.startsWith(dist + path.sep)) return res.writeHead(403).end()
    res.writeHead(200, { 'Content-Type': mime[path.extname(relative)] || 'application/octet-stream' }).end(await fs.readFile(file))
  } catch { res.writeHead(404).end() }
})
await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)})
const origin='http://127.0.0.1:'+server.address().port
const edge=process.env.EDGE_PATH||path.join(process.env['ProgramFiles(x86)']||'C:/Program Files (x86)','Microsoft/Edge/Application/msedge.exe')
const child=spawn(edge,['--headless','--disable-gpu','--disable-background-networking','--disable-component-update',
  '--disable-sync','--disable-extensions','--no-first-run','--no-proxy-server',
  '--remote-debugging-address=127.0.0.1','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],
{windowsHide:true,stdio:'ignore'})
const exited=new Promise(resolve=>{child.on('error',resolve);child.on('exit',resolve)})
child.on('error',error=>errors.push(error.message))
const waiting=new Map()
let socket,serial=0
function send(method,params={}){
  return new Promise((resolve,reject)=>{
    const id=++serial,timer=setTimeout(()=>{waiting.delete(id);reject(Error('CDP timeout '+method))},8000)
    waiting.set(id,msg=>{clearTimeout(timer);msg.error?reject(Error(msg.error.message)):resolve(msg.result)})
    socket.send(JSON.stringify({id,method,params}))
  })
}
async function js(expression){
  const result=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true})
  if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description??result.exceptionDetails.text)
  return result.result.value
}
async function until(check,label,ms=8000){
  for(const end=Date.now()+ms;Date.now()<end;){
    const value=await check()
    if(value)return value
    await sleep(45)
  }
  throw Error('Timed out: '+label)
}
const $=selector=>'document.querySelector('+JSON.stringify(selector)+')'
const pin=n=>'[data-layout-address="'+n+'"]'
const nav='.rail__btn[aria-label="Монитор"], .rail__btn[aria-label="Monitor"]'
const plot='.monitor-stage__plot'
const preview='.monitor-stage__preview'
const active=n=>pin(n)+'[data-layout-editable="true"]'
const query=selector=>until(()=>js('!!'+$(selector)),selector)
const feedback=value=>query('[data-layout-feedback="'+value+'"]')
const click=selector=>js($(selector)+'.click()')
const pointOf=selector=>js('(()=>{const r='+$(selector)+'.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()')
const box=()=>js('(()=>{const r='+$(plot)+'.getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height}})()')
const at=async(x,y)=>{const r=await box();return {x:Math.round(r.left+r.width*x),y:Math.round(r.top+r.height*y)}}
const mouse=(type,point)=>send('Input.dispatchMouseEvent',{type,...point,button:type==='mouseMoved'?'none':'left',
  buttons:type==='mouseReleased'?0:1,clickCount:type==='mouseMoved'?0:1})
const touch=(type,point)=>send('Input.dispatchTouchEvent',{type,touchPoints:point?[{...point,id:1}]:[]})
async function snap(name){
  if(!process.argv[3])return
  const r=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false})
  await fs.mkdir(process.argv[3],{recursive:true})
  await fs.writeFile(path.join(process.argv[3],name),Buffer.from(r.data,'base64'))
}
async function pressKey(key,virtual){
  await send('Input.dispatchKeyEvent',{type:'rawKeyDown',key,code:key,windowsVirtualKeyCode:virtual,nativeVirtualKeyCode:virtual})
  await send('Input.dispatchKeyEvent',{type:'keyUp',key,code:key,windowsVirtualKeyCode:virtual,nativeVirtualKeyCode:virtual})
}
async function beginMouse(number){
  await query(active(number))
  const point=await pointOf(pin(number))
  await mouse('mousePressed',point)
  return point
}

try{
  const port=await until(async()=>{try{return (await fs.readFile(path.join(profile,'DevToolsActivePort'),'utf8')).split(/\r?\n/)[0]}catch{return null}},'Edge')
  const pages=await fetch('http://127.0.0.1:'+port+'/json/list').then(r=>r.json())
  socket=new WebSocket(pages.find(p=>p.type==='page').webSocketDebuggerUrl)
  await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject})
  socket.onmessage=e=>{
    const m=JSON.parse(e.data)
    if(waiting.has(m.id)){waiting.get(m.id)(m);waiting.delete(m.id)}
    if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.text)
    if(m.method==='Network.requestWillBeSent'&&!m.params.request.url.startsWith(origin+'/'))outside.push(m.params.request.url)
  }
  await send('Page.enable')
  await send('Runtime.enable')
  await send('Network.enable')
  await send('Network.setBlockedURLs', { urls: ['https://*', 'file://*', 'http://*.invalid/*'] })
  await send('Emulation.setDeviceMetricsOverride', { width:1366, height:768, deviceScaleFactor:1, mobile:false })

  async function openMonitor(paper = false) {
    const old = await js('performance.timeOrigin')
    await send('Page.navigate', { url: origin + (paper ? '/?paper' : '/') })
    await until(() => js('location.origin === ' + JSON.stringify(origin) +
      ' && document.readyState !== "loading" && performance.timeOrigin !== ' + old), 'fresh document')
    await query(nav)
    await click(nav)
    await query(pin(16))
  }
  const xy = raw => js('(()=>{const e=' + $(raw) + ';return e?[parseFloat(e.style.left),parseFloat(e.style.top)]:null})()')
  const storage = () => js('localStorage.getItem("ozldmx.stage-view.v1")')
  const slot = () => js($('[data-address="16"][data-assigned="true"]') + '?.getAttribute("data-value")')
  const polls = async (n = 3) => {
    const goal = statusReads + n
    await until(() => statusReads >= goal, 'normal polls')
    await sleep(75)
  }
  const samePin = async (address, expected) => {
    const point = await xy(pin(address))
    assert(point && point.every((v, i) => Math.abs(v - expected[i]) < .005), JSON.stringify({ address, expected, point }))
  }
  async function drag(number, target) {
    await beginMouse(number)
    await mouse('mouseMoved', target)
    await query(preview)
    const previewXY = await xy(preview)
    await mouse('mouseReleased', target)
    await feedback('confirmed')
    await samePin(number, previewXY)
    return previewXY
  }
  async function reconnect(nextRoute, delayRead) {
    connected = false
    await query(pin(16) + '[data-layout-editable="false"]')
    assert.match(await js($('#monitor-layout-hint') + '.innerText'), /Только просмотр/)
    assert.equal(await slot(), null, 'offline must not show a cached DMX value')
    let release
    if (delayRead) connectionGate = new Promise(resolve => { release = resolve })
    route = nextRoute
    connected = true
    if (delayRead) {
      await until(async () => /координаты/.test(await js($('#monitor-layout-hint') + '.innerText')), 'wait to bind the new route')
      await samePin(16, [68, 62])
      release()
      connectionGate = null
    }
    await query(active(16))
  }

  if (process.env.OZL_EXPECT_LIVE_STAGE_LOCK === '1') {
    revision = 'a'.repeat(32)
    running = true
    await openMonitor()
    await query(pin(16) + '[data-layout-editable="false"]')
    assert.match(await js($('#monitor-layout-hint') + '.innerText'), /Останови выход DMX/)
    assert.equal(requested.length, 0)
    console.log('PASS sealed 0.6.21 reproduction: current running status makes the stage marker view-only.')
  } else {
    await send('Page.addScriptToEvaluateOnNewDocument', { source: 'if (location.origin === ' + JSON.stringify(origin) + ') {' +
      'const paper = new URLSearchParams(location.search).has("paper");' +
      'localStorage.setItem("ozldmx.appearance.migrated","0.5.2-ny27");' +
      'localStorage.setItem("ozldmx.appearance", JSON.stringify({theme:paper?"paper":"engine-dj",lang:paper?"en":"ru"}));}' })
    await openMonitor()
    await query(pin(16) + '[data-layout-editable="false"]')
    assert.match(await js($('#monitor-layout-hint') + '.innerText'), /не удалось определить/i)
    assert.equal(connectionReads, 0, 'no layout lookup without a valid applied-patch nonce')
    revision = 'a'.repeat(32)
    await query(active(16))
    await js($(plot) + ".scrollIntoView({block:'center'})")
    assert.match(await js($('#monitor-layout-note') + '.innerText'), /Патч и DMX не меняются/)
    assert.equal(await slot(), String(recordedSlot))
    const stationary = await beginMouse(16)
    await mouse('mouseReleased', stationary)
    await query(pin(16) + '[aria-pressed="true"]')
    assert.equal(await storage(), null, 'plain click selects, not saves')

    const beforeLookups = connectionReads
    const target = await at(.88, .18)
    await beginMouse(16)
    await mouse('mouseMoved', target)
    await query(preview)
    await samePin(16, [68, 62])
    assert.equal(await storage(), null, 'ghost is visual only until pointer release')
    const stopped = await xy(preview)
    await snap('stage-local-drag-1366.png')
    await mouse('mouseReleased', target)
    await feedback('confirmed')
    await samePin(16, stopped)
    await samePin(1, [22, 36])
    await polls()
    await samePin(16, stopped)
    assert.equal(connectionReads, beforeLookups, 'move/normal polls do not add an independent connection poll')

    running = true
    await polls(2)
    await query(active(16))
    const live = await drag(16, await at(.44, .29))
    assert.notDeepEqual(live, stopped)
    await js($(pin(16)) + '.focus()')
    await pressKey('ArrowRight', 39)
    await samePin(16, [live[0] + 2, live[1]])
    const A = await xy(pin(16))
    assert.equal(await slot(), String(recordedSlot))
    assert.deepEqual(config, original, 'all applied patch/output data is byte-for-byte independent')
    await snap('stage-local-running-1366.png')

    await openMonitor()
    await query(active(16))
    await samePin(16, A)
    await reconnect('b', true)
    await samePin(16, [68, 62])
    await js($(plot) + ".scrollIntoView({block:'center'})")
    const B = await drag(16, await at(.37, .75))
    assert.notDeepEqual(B, A)
    const raw = await storage()
    assert.equal(JSON.parse(raw).length, 2, 'same fixture and helper nonce still split by active route')
    assert(!raw.includes('.fixture.invalid'), 'no raw route in display settings')
    await reconnect('a')
    await samePin(16, A)
    await reconnect('b')
    await samePin(16, B)

    config.patch[1].profile = 'Alternate'
    gen++
    await polls(2)
    await samePin(16, [68, 62])
    config.patch[1].profile = original.patch[1].profile
    gen++
    await polls(2)
    await samePin(16, B)
    config.patch[1].x = .58
    gen++
    await polls(2)
    await samePin(16, [58, 62])
    config.patch[1].x = original.patch[1].x
    gen++
    await polls(2)
    await samePin(16, B)

    // Actual patch replacement must cancel an in-progress local gesture.
    await js($(plot) + ".scrollIntoView({block:'center'})")
    const abandoned = await at(.18, .4)
    await beginMouse(16)
    await mouse('mouseMoved', abandoned)
    await query(preview)
    const savedB = await storage()
    revision = 'b'.repeat(32)
    await until(async () => !await js('!!' + $(preview)), 'cancel on new applied-patch nonce')
    await mouse('mouseReleased', abandoned)
    await query(active(16))
    await samePin(16, [68, 62])
    assert.equal(await storage(), savedB, 'canceled pointer did not save into the new patch')
    assert.deepEqual(config, original)

    await send('Emulation.setDeviceMetricsOverride', { width:375, height:820, deviceScaleFactor:1, mobile:true })
    await send('Emulation.setTouchEmulationEnabled', { enabled:true, maxTouchPoints:1 })
    await openMonitor(true)
    await query(active(16))
    await js($(plot) + ".scrollIntoView({block:'center'})")
    await sleep(120)
    const touchStart = await pointOf(pin(16)), touchTarget = await at(.52, .76)
    await touch('touchStart', touchStart)
    await touch('touchMove', touchTarget)
    await query(preview)
    await touch('touchCancel')
    await until(async () => !await js('!!' + $(preview)), 'canceled touch')
    await samePin(16, [68, 62])

    await touch('touchStart', touchStart)
    await touch('touchMove', touchTarget)
    await query(preview)
    const touchXY = await xy(preview)
    await touch('touchEnd')
    await feedback('confirmed')
    await samePin(16, touchXY)
    assert.equal(await js('document.documentElement.scrollWidth'), 375)
    assert.match(await js($('#monitor-layout-note') + '.innerText'), /The patch and DMX stay unchanged/)
    await snap('stage-local-touch-375.png')
    await query('[data-layout-reset]')
    await click('[data-layout-reset]')
    await feedback('reset')
    await samePin(16, [68, 62])
    assert.equal(JSON.parse(await storage()).length, 2, 'reset affects only the current route and patch')
    assert.equal(await slot(), String(recordedSlot))
    assert.deepEqual(config, original)
    assert.deepEqual(requested, [], 'not one action, configuration write, Start, Stop or fixture write')
    assert.deepEqual(outside, [])
    assert.deepEqual(errors, [])
    console.log('PASS actual Monitor: stopped/running pointer and keyboard, stable polling, reload, route/fixture/applied XY isolation, offline view, cancel on patch change, 375px touch, scope-local reset; zero HTTP writes.')
  }
}catch(error){
  if(socket?.readyState===WebSocket.OPEN) {
    await snap('stage-failure.png').catch(()=>{})
    try { console.error('Layout event trace:', await js('window.__layoutEvents')) } catch {}
  }
  throw error
}finally{
  if(socket?.readyState===WebSocket.OPEN) {
    await Promise.race([send('Browser.close').catch(()=>{}), sleep(1200)])
    socket.close()
  }
  await Promise.race([exited,sleep(1400)])
  if(child.exitCode===null&&!child.killed)child.kill()
  server.closeAllConnections()
  await new Promise(resolve => server.close(resolve))
  const target=await fs.realpath(profile).catch(()=>'')
  if(target&&path.dirname(target)===tmp&&/^ozl-stage-layout-[a-z0-9]+$/i.test(path.basename(target))){
    await fs.rm(target,{recursive:true,force:true,maxRetries:4,retryDelay:200}).catch(()=>{})
  }
}
