// Usage: node tests/manual-fixtures-production-smoke.mjs <isolated-production-dist>
// Real production App.vue over a fake same-origin helper. No real controller access.
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'

if (!process.argv[2]) throw Error('Pass a production Vite outDir')
const dist = await fs.realpath(process.argv[2])
const saved = JSON.parse(await fs.readFile(new URL('./installed-060-status.json', import.meta.url), 'utf8'))
const fixture = { universe: 1, address: 16, profile: 'BEKBOES DW-8BLL 18CH' }
const peer = { universe: 1, address: 1, profile: 'LED Mini Spider 15CH Show' }
const revision = 'applied-fake-revision'
const leaseToken = 'd'.repeat(32), leaseOwnerId = 'a'.repeat(32), peerOwner = 'b'.repeat(32)
let advertised = false, running = true, connected = true, held = false, maskAcknowledgedStatus = false
let acked = 0, level = 72, peerLevel = 81, releaseUntil = 0, updateError = '', sawInvalidTarget = false
let peerOccupied = false, allowUpdate
let audioCap = false, signal = false, bindings = []
const posted = []
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const values = () => ({ intensity: level, red: 34, green: 112, blue: 88, white: 66 })
const ranges = { intensity: { min: 0, max: 160 }, red: { min: 0, max: 200 }, green: { min: 0, max: 210 }, blue: { min: 0, max: 190 }, white: { min: 0, max: 120 } }
function status() {
  const s = { ...saved, running, error: '', capabilities: { ...saved.capabilities } }
  if (audioCap) {
    s.config = { ...saved.config, manualChannelAudioBindings: bindings }
    s.capabilities.fixturePosition = 1
    s.fixturePositionRevision = 'e'.repeat(32) + '.1'
  }
  const bytes = [...saved.frames['1']]
  bytes[2] = peerLevel
  bytes[4] = 21
  bytes[21] = level
  bytes[23] = signal && bindings.length && running && held ? 68 : 34
  bytes[24] = 112
  bytes[25] = 88
  bytes[26] = 66
  s.frames = { '1': bytes }
  if (!advertised) return s
  s.capabilities.fixtureManual = 1
  s.patchRevision = revision
  const manual = held && !maskAcknowledgedStatus
  const returning = Date.now() < releaseUntil
  s.fixtureManualV1 = { isolatedLightBytes: true, ...(audioCap ? { manualChannelAudio: 1 } : {}), fixtures: [
    { id: '1:16', fixture, mode: manual ? 'manual' : 'music', values: values(), ranges,
      allowed: { capture: !manual && !returning, release: manual, write: manual, motion: false },
      ...(bindings.length ? { audio: { red: { source: bindings[0].source,
        phase: !manual || !running ? 'stored' : signal ? 'tracking' : 'waiting' } } } : {}),
      ...(manual ? { leaseOwnerId, remainingMs: 19700 } : returning ? { transitioning: true } : {}) },
    { id: '1:1', fixture: peer, mode: peerOccupied ? 'manual' : 'music',
      values: { intensity: peerLevel, led1: 21 }, ranges: { intensity: { min: 0, max: 155 }, led1: { min: 0, max: 255 } },
      allowed: { capture: !peerOccupied, release: peerOccupied, write: peerOccupied, motion: false },
      ...(peerOccupied ? { leaseOwnerId: peerOwner, remainingMs: 19000 } : {}) },
    // Even a shaped status record is ignored if it is absent from the applied patch.
    { id: '1:17', fixture: { ...fixture, address: 17 }, mode: 'music', values: values(), ranges,
      allowed: { capture: true, release: true, write: true, motion: true } },
  ] }
  return s
}
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff': 'font/woff', '.woff2': 'font/woff2' }
const server = createServer(async (req, res) => {
  const route=new URL(req.url,'http://127.0.0.1').pathname
  const json=(data,code=200)=>{res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data))}
  if (route === '/api/status' && req.method === 'GET') return connected ? json(status()) : json({ error: 'fixture offline' }, 503)
  if (route === '/api/profiles' && req.method === 'GET') return json([])
  if (route === '/api/info' && req.method === 'GET') return json({ version: 'test', sshHost: 'fixture.invalid' })
  if (route === '/api/action' && req.method === 'POST') {
    let text=''
    for await (const bytes of req) text+=bytes
    const request = JSON.parse(text); posted.push(request)
    if (request.action === 'configure' && audioCap) {
      if (JSON.stringify(request.manualChannelAudioBefore) !== JSON.stringify(bindings) ||
          JSON.stringify(request.config?.manualChannelAudioBindings) !== JSON.stringify([{ fixture, field: 'red', source: 'bass' }]) ||
          Object.hasOwn(request.config, 'patch')) {
        sawInvalidTarget = true
        return json({ error: 'unsafe Show change' }, 400)
      }
      bindings = request.config.manualChannelAudioBindings
      return json(status())
    }
    if (request.action !== 'fixture-manual' || request.patchRevision !== revision || JSON.stringify(request.fixture) !== JSON.stringify(fixture)) {
      sawInvalidTarget = true
      return json({ error: 'invalid fixture identity' }, 400)
    }
    const ack = { applied: true, patchRevision: revision, fixture, mode: 'manual', leaseOwnerId, leaseMs: 20000 }
    if (request.op === 'takeover' && !request.leaseToken && !held) {
      held = true; acked++
      return json({ ...ack, leaseToken })
    }
    if (request.leaseToken !== leaseToken || !held) return json({ error: 'fixture control lease is missing, expired or owned by another operator' }, 400)
    if (request.op === 'release') {
      held = false; releaseUntil = Date.now() + 1200
      return json({ applied: true, patchRevision: revision, fixture, mode: 'music' })
    }
    if (request.op === 'update' && request.values) {
      if (updateError && Object.keys(request.values).length) return json({ error: updateError }, 400)
      if (Number.isInteger(request.values.intensity)) {
        await new Promise(done => { allowUpdate = done })
        level = request.values.intensity
      }
      return json(ack)
    }
    return json({ error: 'unsupported command' }, 400)
  }
  if (route.startsWith('/api/')) return json({ error: 'unexpected endpoint' }, 404)
  const rel=route==='/'?'index.html':/^\/assets\/[A-Za-z0-9_.-]+$/.test(route)?route.slice(1):null
  if (!rel) { res.writeHead(404).end(); return }
  try { res.writeHead(200,{'Content-Type':mime[path.extname(rel)]||'application/octet-stream'});res.end(await fs.readFile(path.join(dist,rel))) }
  catch { res.end() }
})
await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)})
const origin='http://127.0.0.1:'+server.address().port
const tmp=await fs.realpath(os.tmpdir()), profile=await fs.mkdtemp(path.join(tmp,'ozl-prod-manual-'))
const edge=path.join(process.env['ProgramFiles(x86)']||'C:/Program Files (x86)','Microsoft/Edge/Application/msedge.exe')
const child=spawn(edge,['--headless','--disable-gpu','--disable-background-networking','--disable-component-update','--disable-sync','--disable-extensions','--no-first-run','--remote-debugging-address=127.0.0.1','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{windowsHide:true,stdio:'ignore'})
const exited=new Promise(resolve=>child.once('exit',resolve))
let socket,seq=0
const waiting=new Map(),errs=[]
child.on('error',e=>errs.push(e.message))
function send(method,params={}) {
  return new Promise((resolve,reject)=>{
    const id=++seq,timer=setTimeout(()=>{waiting.delete(id);reject(Error('CDP timeout '+method))},6000)
    waiting.set(id,msg=>{clearTimeout(timer);msg.error?reject(Error(msg.error.message)):resolve(msg.result)})
    socket.send(JSON.stringify({id,method,params}))
  })
}
async function js(expression) {
  const result=await send('Runtime.evaluate',{expression,returnByValue:true})
  if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description??result.exceptionDetails.text)
  return result.result.value
}
async function until(check,label,timeout=8000) {
  for(const end=Date.now()+timeout;Date.now()<end;){const value=await check();if(value)return value;await sleep(65)}
  throw Error('Timed out: '+label)
}
const $=sel=>'document.querySelector('+JSON.stringify(sel)+')'
const click=sel=>js($(sel)+'.click()')
const exists=sel=>until(()=>js('!!'+$(sel)),sel)
const toolbar='.rail button[aria-label="Ручной DMX"]'
const headRow='.manual-fixtures__item:has([title="BEKBOES DW-8BLL 18CH"])'
const peerRow='.manual-fixtures__item:has([title="LED Mini Spider 15CH Show"])'
const thumb='[data-address="22"] input[type=range]'
const valueWrites=()=>posted.filter(p=>p.op==='update' && Object.keys(p.values).length)
const rawAt=(address,value)=>js(`document.querySelector('[data-address="${address}"] .manual-channel-bank__actual')?.textContent.trim()===${JSON.stringify(String(value))}`)
const pointer=(type,mouse)=>send('Input.dispatchMouseEvent',{type,...mouse,...(type==='mouseMoved'?{}:{button:'left',buttons:type==='mousePressed'?1:0,clickCount:1})})
const key=async(name,vk)=>{
  const options={key:name,code:name,windowsVirtualKeyCode:vk,nativeVirtualKeyCode:vk}
  await send('Input.dispatchKeyEvent',{type:'rawKeyDown',...options})
  await send('Input.dispatchKeyEvent',{type:'keyUp',...options})
}
const slideAt=ratio=>js(`(() => {const rail=${$(thumb)}; const r=rail.getBoundingClientRect(); return {x:r.left + 9 + (r.width - 18)*${ratio},y:r.top + r.height/2};})()`)
const stoppedMark=()=>js($('.manual-fixtures__notice')+"?.innerText.includes('остановлен')")

try {
  const port=await until(async()=>{try{return (await fs.readFile(path.join(profile,'DevToolsActivePort'),'utf8')).trim().split(/\r?\n/)[0]}catch{return null}},'Edge')
  const pages=await fetch('http://127.0.0.1:'+port+'/json/list').then(r=>r.json())
  socket=new WebSocket(pages.find(t=>t.type==='page').webSocketDebuggerUrl)
  await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject})
  socket.onmessage=e=>{const msg=JSON.parse(e.data)
    if(waiting.has(msg.id)){waiting.get(msg.id)(msg);waiting.delete(msg.id)}
    if(msg.method==='Runtime.exceptionThrown') errs.push(msg.params.exceptionDetails.text)
  }
  await send('Page.enable');await send('Runtime.enable');await send('Network.enable')
  await send('Network.setBlockedURLs',{urls:['https://*']})
  await send('Emulation.setDeviceMetricsOverride',{width:1366,height:768,deviceScaleFactor:1,mobile:false})
  await send('Page.navigate',{url:origin})
  await exists('.rail__btn')
  await exists(toolbar)
  await click(toolbar)
  await click(headRow)
  assert(await js($('.manual-fixtures__notice')+".innerText.includes('только просмотр')"))
  assert.equal(await js("document.querySelectorAll('.manual-channel-bank__row').length"),18)
  assert.equal(await js("document.querySelectorAll('.manual-channel-bank input').length"),0,'old helper exposes only monitor values')
  assert.equal(posted.length,0)
  advertised = true
  await exists(thumb)
  assert.equal(await js($(thumb)+'.disabled'),true,'Auto listens but does not write')
  assert.equal(await js($(thumb)+'.value'),'72')
  level = 95
  await until(() => rawAt(22,95), 'automatic readback moved')
  assert.equal(await js($(thumb)+'.value'),'95')
  assert.equal(posted.length,0,'moving automatic readback sends nothing')
  assert.equal(await js("document.querySelectorAll('.manual-channel-bank__row').length"),18)
  assert.equal(await js("!!document.querySelector('[data-address=\"28\"] input')"),false,'laser stays read-only')
  assert.equal(await js("!!document.querySelector('[data-address=\"16\"] input')"),false,'motor stays read-only')

  maskAcknowledgedStatus = true
  await click('[data-op="takeover"]')
  await until(() => acked === 1, 'real wire ACK')
  assert.equal(await js($('.fixture-control-mode__state')+'.dataset.owner'),'music','no ownership without confirming GET')
  assert(await js($('.fixture-control-mode__state')+".innerText.includes('Беру управление')"))
  assert.equal(await js($(thumb)+'.disabled'),true)
  assert.equal(await js($('.show-toolbar__blackout')+'.disabled'),false)
  maskAcknowledgedStatus = false
  await exists('.fixture-control-mode__state[data-owner="manual-self"]')
  assert.equal(await js("document.querySelectorAll('.manual-fixtures__item').length"),2,'reject status-only ghost fixture')
  assert.equal(await js($('[data-address="22"] input[type=number]')+'.max'),'160')
  assert.equal(await js($(thumb)+'.disabled'),false)

  await js($(thumb)+".value='135';"+$(thumb)+".dispatchEvent(new Event('input',{bubbles:true}));"+$(thumb)+".dispatchEvent(new Event('change',{bubbles:true}))")
  assert.equal(valueWrites().length,0,'programmatic events cannot send')
  const at = await slideAt(.39)
  const moved = await slideAt(.51)
  await pointer('mouseMoved',at)
  await pointer('mousePressed',at)
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',...moved,button:'left',buttons:1})
  const grabbed = Number(await js($(thumb)+'.value'))
  assert(grabbed > 104 && grabbed <= 160, 'trusted grab moves the thumb: ' + grabbed)
  level = 31
  await until(() => rawAt(22,31), 'actual byte changed during grab')
  assert.equal(Number(await js($(thumb)+'.value')),grabbed,'new frame never pulls a grabbed motorized thumb away')
  assert.equal(valueWrites().length,0,'while held, only the local preview moves')
  await pointer('mouseReleased',moved)
  await until(() => valueWrites().length === 1 && !!allowUpdate,'release sends a single scoped update')
  assert.deepEqual(valueWrites()[0].values,{intensity:grabbed})
  assert.deepEqual(valueWrites()[0].fixture,fixture)
  assert.equal(await js($(thumb)+'.disabled'),true,'in-flight mutation is bounded')
  assert.equal(Number(await js($(thumb)+'.value')),grabbed)
  assert(await rawAt(22,31),'the real frame is separate from the pending command')

  await js($(headRow)+'.focus()')
  await key('ArrowUp',38)
  await until(() => js($(peerRow)+".getAttribute('aria-current')==='true'"),'keyboard moves immediately to second bank')
  await until(() => rawAt(3,81),'other fixture readback available even while update pending')
  assert.equal(await js($('.fixture-control-mode__state')+'.dataset.owner'),'music')
  const beforeSwitch = posted.filter(p=>p.op!=='update' || Object.keys(p.values).length).length
  peerLevel = 123
  await until(() => rawAt(3,123),'second fixture remains independently Automatic')
  allowUpdate()
  await until(() => level === grabbed, 'backend accepted original bank unchanged')
  assert.equal(posted.filter(p=>p.op!=='update' || Object.keys(p.values).length).length,beforeSwitch,'selecting sends no takeover, release or update')
  assert.equal(await js("!!document.querySelector('[data-testid=manual-byte-status]')"),false,'old reply not shown in the other fixture')
  assert.equal(await js($('[data-address="5"] input[type=range]')+'.value'),'21','confirmed LED channel has its own byte readback')
  await click(headRow)
  await until(() => rawAt(22,grabbed),'return to authoritative updated bank')
  level = 108
  await until(() => rawAt(22,108),'manual output follows later frame')
  assert.equal(await js($(thumb)+'.value'),'108','released fader follows new actual readback')
  assert.equal(valueWrites().length,1)

  updateError = 'fixture control intensity is unavailable or outside its applied range'
  await js($(thumb)+'.focus()')
  await key('ArrowRight',39)
  await exists('.fixture-control-mode__error')
  assert(await js($('.fixture-control-mode__error')+".innerText.includes('допустимый диапазон')"))
  assert.equal(valueWrites().length,2,'keyboard release commits once')
  assert.equal(await js($(thumb)+'.value'),'108','rejected update reverts to frame')
  assert(!(await js('document.body.innerText')).includes(leaseToken))
  updateError = ''

  assert.equal(await js("!!document.querySelector('[data-testid=manual-source-24]')"),false,'old capability never displays sources')
  audioCap = true
  const sourceSelect = '[data-testid="manual-source-24"]'
  await exists(sourceSelect)
  const noWritesWhileEditing = posted.length
  await click(sourceSelect)
  await exists('[role=listbox]')
  await js("Array.from(document.querySelectorAll('[role=option]')).find(x=>x.textContent.trim()==='Низкие').click()")
  assert(await js("document.querySelector('[data-address=\"24\"] .manual-channel-bank__source-state').innerText.includes('Не применено')"))
  assert.equal(posted.length,noWritesWhileEditing,'choosing a source edits Show draft only')
  assert.equal(await js($('[data-address="24"] input[type=range]')+'.disabled'),false,'draft does not take control of the fader')
  assert.equal(await js("!!document.querySelector('[data-testid=manual-source-28]')"),false,'laser never exposes source')
  const apply = '.show-toolbar button:has(.bi-check2)'
  await click(apply)
  await until(() => bindings.length===1,'source persisted through ordinary Apply')
  await exists('[data-address="24"] [data-audio-phase="waiting"]')
  assert.equal(await js($('[data-address="24"] input[type=range]')+'.disabled'),true,'applied source owns red only')
  assert.equal(await js($(thumb)+'.disabled'),false,'unbound dimmer still hand controlled')
  signal = true
  await exists('[data-address="24"] [data-audio-phase="tracking"]')
  await until(() => rawAt(24,68),'active source follows the only changed byte at runtime')
  assert.equal(await js($('[data-address="24"] input[type=range]')+'.value'),'68')
  signal = false
  await exists('[data-address="24"] [data-audio-phase="waiting"]')
  await until(() => rawAt(24,34),'loss of signal follows real fallback byte')
  assert.equal(valueWrites().length,2,'audio readback does not start a client write loop')
  assert.equal(posted.filter(p=>p.action==='configure').length,1)

  peerOccupied = true
  await click(peerRow)
  await exists('.fixture-control-mode__state[data-owner="manual-other"]')
  assert(await js($('[data-op="takeover"]')+'.disabled && '+$('[data-op="release"]')+'.disabled'))
  await click('.rail__btn[aria-label="Обзор"]')
  await until(()=>posted.some(p=>p.op==='update'&&Object.keys(p.values).length===0),'background lease renewal',9500)
  assert(posted.filter(p=>p.action==='fixture-manual').every(p=>p.op==='takeover'?!p.leaseToken:p.leaseToken===leaseToken))
  assert.equal(await js(`JSON.stringify(localStorage).includes("${leaseToken}") || JSON.stringify(sessionStorage).includes("${leaseToken}")`),false)

  await click('.rail__btn[aria-label="Приборы"]')
  await until(()=>js('document.querySelectorAll(".tree__item").length===2'),'applied patch')
  await js("Array.from(document.querySelectorAll('.tree__item')).find(row=>row.textContent.includes('BEKBOES')).click()")
  await exists('.studio-inspector [data-op="release"]')
  await click('.studio-inspector [data-op="release"]')
  await until(()=>!held,'release at helper')
  await until(()=>js($('.studio-inspector .fixture-control-mode__state')+".innerText.includes('возвращается')"),'release transition')
  assert.equal(await js($('.studio-inspector [data-op="takeover"]')+'.disabled'),true)
  assert.equal(posted.at(-1).op,'release')
  assert(!('values' in posted.at(-1)))
  await click(toolbar)
  await click(headRow)
  running=false
  await until(stoppedMark,'output stop gates')
  assert(await js($(thumb)+'.disabled'))
  assert(await js($('.manual-fixtures__info')+".innerText.includes('Предпросмотр')"))
  connected=false
  await until(()=>js($('.manual-fixtures__notice')+".innerText.includes('Нет связи')"),'offline gates')
  await until(()=>rawAt(22,'—'),'offline never shows stale frame')
  await send('Emulation.setDeviceMetricsOverride',{width:375,height:667,deviceScaleFactor:1,mobile:false})
  assert(await js("document.querySelector('.manual-fixtures').getBoundingClientRect().right<=innerWidth"))
  assert(!sawInvalidTarget)
  assert.deepEqual(errs,[])
  assert(posted.every(p=>['fixture-manual','configure'].includes(p.action)))
  connected = true
  await send('Page.reload')
  await exists(toolbar)
  await click(toolbar)
  await exists(headRow)
  await click(headRow)
  await exists('[data-address="24"] [data-audio-phase="stored"]')
  assert.equal(await js($(thumb)+'.disabled'),true,'reattached page has a saved source but no running output or lease')
  assert.equal(posted.filter(p=>p.action==='configure').length,1)
  console.log('PASS real Studio entry: actual motorized frames, separate fixture leases and banks, guarded hand commands, audio saved/apply/readback/reload, stale fallback, no hardware.')
} finally {
  allowUpdate?.()
  if(socket?.readyState===WebSocket.OPEN){await send('Browser.close').catch(()=>{});socket.close()}
  await Promise.race([exited,sleep(1400)])
  if(child.exitCode===null&&!child.killed)child.kill()
  server.closeAllConnections();server.close()
  const actual=await fs.realpath(profile).catch(()=>'')
  if(actual&&path.dirname(actual)===tmp&&/^ozl-prod-manual-[a-z0-9]+$/i.test(path.basename(actual))) {
    await fs.rm(actual,{recursive:true,force:true,maxRetries:4,retryDelay:200}).catch(()=>{})
  }
}
