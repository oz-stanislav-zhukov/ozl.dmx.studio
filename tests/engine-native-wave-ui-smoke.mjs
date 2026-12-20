import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { serveGeneratedCoverFixture } from './engine-generated-cover-fixture.mjs'

if (!process.argv[2]) throw Error('Pass an isolated production renderer dist path')
const dist = await fs.realpath(process.argv[2])
const template = JSON.parse(await fs.readFile(new URL('./installed-060-status.json', import.meta.url), 'utf8'))
const gen = {
  a:'0123456789abcdef0123456789abcd11',
  hold:'0123456789abcdef0123456789abcd22',
  next:'0123456789abcdef0123456789abcd33',
  reject:'0123456789abcdef0123456789abcd44',
  b:'0123456789abcdef0123456789abcd55',
}
const title = 'Same displayed title on each generation'
const strict = process.env.OZL_ENFORCE_NATIVE_R4 === '1'
const duration = deck => strict ? (deck === 1 ? 1440950 : 1999) : 256000
const coverage = deck => deck === 1 ? 1440000 : 1000
const requestLog = []
const disallowed = []
const unexpected = []
let mode = 'a'
let staleOne = false
let position = 1
let releaseLate
const late = new Promise(resolve => { releaseLate = resolve })

function meta(deck, generation) {
  return { deck, generation, sourceId:'local:' + deck, title, artist:'Analysis fixture',
    ageMs:0, key:'5B', durationMs:duration(deck), artwork:false, waveform:true }
}
function status() {
  const clocks = [1,2].map(deck => ({
    deck, source:'local', sourceId:'local:' + deck, observedAgeMs:0, stale:deck === 1 && staleOne, at:Date.now(),
    playing:false, cue:false, bpm:120, currentBpm:120, pitch:0, beat:1, positionMs:deck === 1 ? position : strict ? 1500 : 120000,
  }))
  return { ...template, running:false, deckError:'', decksAgeMs:0, decks:clocks,
    deckMediaV1:{ decks:[meta(1,gen[mode]), meta(2,gen.b)] } }
}
function wave(deck, generation) {
  const bins = strict && deck === 2 ? 128 : 1024
  const triples = Buffer.alloc(bins * 3)
  const amplitudes = {
    [gen.a]:[245,73,29], [gen.hold]:[250,250,250], [gen.next]:[18,149,244],
    [gen.reject]:[240,32,220], [gen.b]:[108,186,82],
  }
  const row = amplitudes[generation]
  for (let i=0;i<bins;i++) {
    triples[i*3] = row[0] - i % 11
    triples[i*3+1] = row[1] - i % 6
    triples[i*3+2] = row[2] - i % 3
  }
  return { version:1, deck, generation, sourceId:'local:' + deck, durationMs:duration(deck),
    binsPerSecond:strict ? bins * 1000 / coverage(deck) : 4, encoding:'uint8', bands:triples.toString('base64'),
    ...(strict ? { kind:'native-overview', coverageMs:coverage(deck) } : {}) }
}
const mime = { '.html':'text/html', '.css':'text/css', '.js':'text/javascript',
  '.woff2':'font/woff2', '.woff':'font/woff' }
const json = (res, body, type='application/json') => {
  if (!res.destroyed) res.writeHead(200, { 'Content-Type':type, 'Cache-Control':'no-store' }).end(JSON.stringify(body))
}
const server = createServer(async(req,res) => {
  if (req.method !== 'GET' || Number(req.headers['content-length'] || 0) > 0) {
    disallowed.push(req.method)
    return res.writeHead(405).end()
  }
  const target = new URL(req.url, 'http://127.0.0.1')
  const route = target.pathname
  if (req.headers.authorization || (route.startsWith('/api/') && (target.search || req.headers.range))) {
    disallowed.push(route)
    return res.writeHead(400).end()
  }
  if (route === '/api/status') return json(res,status())
  if (route === '/api/info') return json(res,{ version:'native-wave-fixture' })
  if (route === '/api/profiles') return json(res,[])
  if (serveGeneratedCoverFixture(req, res, target, ['neutral', '5B'])) return
  const m = /^\/api\/engine-media\/([12])\/([0-9a-f]{32})\/waveform$/.exec(route)
  if (m) {
    const deck = Number(m[1]), generation = m[2]
    const allowed = deck === 2 ? generation === gen.b : generation !== gen.b && Object.values(gen).includes(generation)
    if (!allowed) { disallowed.push(route); return res.writeHead(404).end() }
    requestLog.push({ deck, generation, route })
    if (generation === gen.hold) await late
    return json(res,wave(deck,generation),generation === gen.reject ? 'text/plain' : undefined)
  }
  if (route.startsWith('/api/')) { disallowed.push(route); return res.writeHead(404).end() }
  const rel = route === '/' ? 'index.html' : /^\/assets\/[A-Za-z0-9_.-]+\.(?:js|css|woff2?)$/.test(route) ? route.slice(1) : null
  if (!rel) return res.writeHead(404).end()
  try {
    const file = await fs.realpath(path.join(dist,rel))
    if (!file.startsWith(dist+path.sep)) return res.writeHead(404).end()
    res.writeHead(200, { 'Content-Type':mime[path.extname(file)] ?? 'application/octet-stream' }).end(await fs.readFile(file))
  } catch { res.writeHead(404).end() }
})
await new Promise((ok,fail) => { server.once('error',fail);server.listen(0,'127.0.0.1',ok) })
const origin = 'http://127.0.0.1:' + server.address().port
const tmp = await fs.realpath(os.tmpdir())
const profile = await fs.mkdtemp(path.join(tmp,'ozl-native-wave-ui-'))
const edge = path.join(process.env['ProgramFiles(x86)'] || 'C:/Program Files (x86)','Microsoft/Edge/Application/msedge.exe')
const child = spawn(edge, [
  '--headless','--disable-gpu','--disable-background-networking','--disable-component-update','--disable-sync',
  '--disable-extensions','--no-first-run','--no-default-browser-check','--no-proxy-server',
  '--remote-debugging-address=127.0.0.1','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank',
],{ windowsHide:true, stdio:'ignore' })
const exited = new Promise(ok => { child.once('exit',ok);child.once('error',ok) })
const pause = n => new Promise(ok => setTimeout(ok,n))
const pending = new Map(), runtimeErrors = []
let ws, browserEndpoint, serial = 0

async function until(fn,label,ms=10000) {
  for (const end=Date.now()+ms;Date.now()<end;) {
    const ok=await fn()
    if(ok)return ok
    await pause(70)
  }
  throw Error('Timed out: ' + label)
}
function send(method,params={}) {
  return new Promise((resolve,reject) => {
    const id=++serial
    const timeout=setTimeout(() => { pending.delete(id);reject(Error('CDP timeout: '+method)) },6000)
    pending.set(id,m => { clearTimeout(timeout);m.error?reject(Error(m.error.message)):resolve(m.result) })
    ws.send(JSON.stringify({ id,method,params }))
  })
}
async function js(expression) {
  const r=await send('Runtime.evaluate',{ expression,returnByValue:true })
  if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)
  return r.result.value
}
const viewport=(width,height)=>send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false})
const lane = d => js('(() => {'+
  'const e=document.querySelector(".eos__lane[data-deck=\\"'+d+'\\"]"); if(!e)return null;'+
  'const bands=[...e.querySelectorAll(".eos__wave-band")];'+
  'return {label:!!e.querySelector("[data-native-wave]"), colors:bands.map(x=>getComputedStyle(x).fill),'+
  'shapes:bands.map(x=>x.getAttribute("d")), head:e.querySelector(".eos__playhead")?.getAttribute("x1") ?? null,'+
  'core:!!e.querySelector(".eos__wave-core"), width:e.getBoundingClientRect().width};'+
  '})()')

try {
  const [p,browserPath]=await until(async()=>{
    try {
      const fields=(await fs.readFile(path.join(profile,'DevToolsActivePort'),'utf8')).split(/\r?\n/)
      return /^[1-9][0-9]{3,4}$/.test(fields[0]) && /^\/devtools\/browser\/[0-9a-f-]{36}$/.test(fields[1]) ? fields : null
    } catch { return null }
  },'private Edge CDP')
  browserEndpoint='ws://127.0.0.1:'+p+browserPath
  const tabs=await fetch('http://127.0.0.1:'+p+'/json/list').then(x=>x.json())
  ws=new WebSocket(tabs.find(x=>x.type==='page').webSocketDebuggerUrl)
  await new Promise((ok,fail)=>{ws.onopen=ok;ws.onerror=fail})
  ws.onmessage=e=>{
    const m=JSON.parse(e.data)
    if(m.id){const f=pending.get(m.id);if(f){pending.delete(m.id);f(m)};return}
    if(m.method==='Runtime.exceptionThrown')runtimeErrors.push(m.params.exceptionDetails.text)
    if(m.method==='Network.requestWillBeSent') {
      const req=m.params.request
      if (req.url.startsWith(origin+'/') && (/\/(?:audio|pcm|stream|file)(?:\/|$)|\.(?:mp3|wav|flac|m4a|aiff|ogg|opus)$/i.test(new URL(req.url).pathname)||req.method!=='GET')) unexpected.push(req.url)
    }
  }
  await send('Page.enable');await send('Runtime.enable');await send('Network.enable')
  await send('Network.setBlockedURLs',{urls:['https://*','file://*','data:audio/*','http://*.invalid/*']})
  await viewport(1366,768);await send('Page.navigate',{url:origin+'/'})
  const button=JSON.stringify('button[aria-label="Engine OS"]')
  await until(()=>js('!!document.querySelector('+button+')'),'Engine OS rail')
  await js('document.querySelector('+button+').click()')
  await until(async()=> (await lane(1))?.label && (await lane(2))?.label,'native lanes A/B')
  const originalA=await lane(1), originalB=await lane(2)
  for(const row of [originalA,originalB]) {
    assert.equal(row.shapes.length,3)
    assert.equal(new Set(row.colors).size,3,'RGB paint uses real distinguishable fills')
    assert.equal(row.core,false,'no fabricated RMS core')
  }
  assert.notDeepEqual(originalA.shapes,originalB.shapes)
  if (strict) {
    assert.ok(Number(originalA.head)>0 && Number(originalA.head)<.01,'long sub-Hz source near absolute start')
    assert.ok(Math.abs(Number(originalB.head)-1500*1000/duration(2))<.0001,'short deck playhead remains on full duration, in unmeasured tail')
    for (const band of originalB.shapes) {
      const points = [...band.matchAll(/([\d.]+),([\d.]+)/g)].map(([,x,y])=>[Number(x),Number(y)])
      assert.ok(points.some(([x,y])=>x<499 && y!==50),'real RGB analysis present before coverage end')
      assert.ok(points.filter(([x])=>x>505).every(([,y])=>y===50),'never paint amplitudes into unmeasured tail')
    }
  }
  position=duration(1)
  await until(async()=>{
    const row=await lane(1)
    return strict ? row?.head==='1000' : row?.shapes[0]!==originalA.shapes[0]
  },'move to the last sample of the song')
  const atEnd=await lane(1)
  assert.equal(atEnd.label,true,'valid endpoint must still draw')
  if(strict)assert.deepEqual(atEnd.shapes,originalA.shapes,'full overview does not scroll with its playhead')
  assert.deepEqual((await lane(2)).shapes,originalB.shapes,'position is independent')
  position=110000
  mode='hold'
  await until(()=>requestLog.some(x=>x.generation===gen.hold),'old in-flight request')
  await until(async()=> (await lane(1))?.shapes.length===0,'clear canceled/currently loading generation')
  mode='next'
  await until(async()=> (await lane(1))?.label,'replacement with identical titles')
  const newA=await lane(1)
  assert.notDeepEqual(newA.shapes,atEnd.shapes)
  releaseLate()
  await pause(320)
  assert.deepEqual((await lane(1)).shapes,newA.shapes,'late wave was discarded after same-title reload')
  assert.deepEqual((await lane(2)).shapes,originalB.shapes)
  mode='reject'
  await until(()=>requestLog.some(x=>x.generation===gen.reject),'wildcard-free MIME rejection request')
  await until(async()=> (await lane(1))?.shapes.length===0,'invalid MIME must leave no waveform')
  assert.equal((await lane(2)).label,true)
  mode='next'
  await until(async()=> (await lane(1))?.label,'recovered valid generation')
  staleOne=true
  await until(async()=> (await lane(1))?.shapes.length===0,'stale deck must clear')
  assert.equal((await lane(2)).label,true)
  await viewport(375,667)
  assert.ok((await lane(2)).width>0,'right deck disappeared at narrow width')
  assert.deepEqual(disallowed,[])
  assert.deepEqual(unexpected,[])
  assert.deepEqual(runtimeErrors,[])
  assert.ok(requestLog.every(x=>x.route==='/api/engine-media/'+x.deck+'/'+x.generation+'/waveform'))
  console.log('PASS hidden Studio: two RGB analysis decks, near-start and end position, independent B, same-title generation race, MIME/stale clear, 1366 and 375; no audio/files/commands.' +
    (strict ? ' Exact native-overview kind, sub-Hz and unmeasured-tail verified.' : ' Legacy wire.'))
} finally {
  releaseLate()
  if(browserEndpoint) await new Promise(ok=>{
    const browser=new WebSocket(browserEndpoint)
    const done=()=>{ clearTimeout(timeout); browser.close(); ok() }
    const timeout=setTimeout(done,2000)
    browser.onopen=()=>browser.send(JSON.stringify({id:1,method:'Browser.close',params:{}}))
    browser.onmessage=done; browser.onerror=done; browser.onclose=done
  })
  ws?.close()
  if(child.exitCode===null&&child.signalCode===null)child.kill()
  await Promise.race([exited,pause(1700)])
  server.closeAllConnections()
  await new Promise(ok=>server.close(ok))
  const actual=await fs.realpath(profile).catch(()=>'')
  if(path.dirname(actual)===tmp&&path.basename(actual).startsWith('ozl-native-wave-ui-')){
    try { await fs.rm(actual,{recursive:true,force:true,maxRetries:6,retryDelay:150}) } catch {}
  }
}

