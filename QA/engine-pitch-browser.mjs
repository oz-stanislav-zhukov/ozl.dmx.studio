// Windows Edge smoke on a production Studio build. Only a synthetic loopback GET feed.
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { defaultConfig } from '../web/src/services/defaults.ts'

const root = await fs.realpath(fileURLToPath(new URL('..', import.meta.url)))
assert.match(path.basename(root), /^ozl-deck-pitch-(?:619|621|622|623|624)-[a-f0-9]+$/)
const dist = path.join(root, 'dist-pitch')
const index = await fs.readFile(path.join(dist, 'index.html'))
const assetNames = new Set(await fs.readdir(path.join(dist, 'assets')))
const indexes = [...assetNames].filter(name => /^index-[\w-]+\.js$/.test(name))
assert.equal(indexes.length, 1)
const contentType = {'.js':'application/javascript','.css':'text/css','.woff':'font/woff','.woff2':'font/woff2'}
const statuses = (deck, values = {}) => ({ deck, source:'local', sourceId:'local:'+deck, master:deck===1,
  lead:deck===1, playing:deck===1, cue:false, bpm:128, currentBpm:128, pitch:0, beat:1.25, positionMs:13000,
  stale:false, observedAgeMs:0, ...values })
const snapshots = [
  [statuses(1,{currentBpm:128.001556396484}), statuses(2,{bpm:130,currentBpm:128.001556396484})],
  [statuses(1,{currentBpm:144}), statuses(2,{bpm:130,currentBpm:130,source:'peer',sourceId:'peer:2'})],
  [statuses(1,{currentBpm:0}), statuses(1,{source:'peer',sourceId:'peer:1',currentBpm:150}),
    statuses(2,{source:'prolink',sourceId:'prolink:2',pitch:-3.75,bpm:128,currentBpm:144})],
  [statuses(1,{currentBpm:144,observedAgeMs:1000}), statuses(2,{currentBpm:130,observedAgeMs:1000})],
]
const calls = { writes:0, status:0, outside:0 }
const faults = []
let sample = 0, origin
const json = (res, body, code=200) => res.writeHead(code, {
  'Content-Type':'application/json', 'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff',
}).end(JSON.stringify(body))
const site = http.createServer((req,res) => {
  if (req.socket.remoteAddress !== '127.0.0.1' || req.headers.host !== new URL(origin).host) {
    return res.writeHead(403).end()
  }
  if (req.method !== 'GET') { ++calls.writes; return json(res,{},405) }
  const route = new URL(req.url,origin).pathname
  if (route === '/api/status') {
    ++calls.status
    return json(res,{ config:defaultConfig(), running:false, profiles:{}, capabilities:{deckTelemetry:1},
      deckError:'', decksAgeMs:sample===3?500:0, decks:snapshots[sample],
      clock:{source:'manual', playing:false, bpm:166, beat:0} })
  }
  if (route === '/api/info') return json(res,{ version:'pitch-fixture' })
  if (route === '/api/profiles') return json(res,[])
  if (route === '/') return res.writeHead(200, {
    'Content-Type':'text/html;charset=utf-8', 'Content-Security-Policy':"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:",
  }).end(index)
  const name = route.match(/^\/assets\/([a-zA-Z0-9_.-]+)$/)?.[1]
  if (!name || !assetNames.has(name)) return res.writeHead(404).end()
  return fs.readFile(path.join(dist,'assets',name)).then((bytes) => {
    res.writeHead(200,{'Content-Type':contentType[path.extname(name)] || 'application/octet-stream'}).end(bytes)
  },()=>res.writeHead(404).end())
})
await new Promise((resolve,reject) => {site.once('error',reject);site.listen(0,'127.0.0.1',resolve)})
origin = 'http://127.0.0.1:'+site.address().port

const profile = await fs.mkdtemp(path.join(root,'edge-proof-'))
const edge = path.join(process.env['ProgramFiles(x86)']||'C:/Program Files (x86)','Microsoft/Edge/Application/msedge.exe')
const browser = spawn(edge,[
  '--headless','--disable-gpu','--disable-background-networking','--disable-component-update',
  '--disable-sync','--disable-extensions','--no-first-run','--no-default-browser-check','--no-proxy-server',
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
  '--remote-debugging-address=127.0.0.1','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank',
],{windowsHide:true,stdio:'ignore'})
const ended = new Promise(resolve => {browser.once('exit',resolve);browser.once('error',resolve)})
const sleep = (ms) => new Promise(resolve => setTimeout(resolve,ms))
let ws, seq=0
const pending = new Map()
function cdp(method, params={}) {
  return new Promise((resolve,reject) => {
    const id = ++seq
    const timeout = setTimeout(()=>{pending.delete(id);reject(Error('CDP '+method+' timed out'))},4500)
    pending.set(id,m=>{clearTimeout(timeout);m.error?reject(Error(m.error.message)):resolve(m.result)})
    ws.send(JSON.stringify({id, method, params}))
  })
}
async function js(expression) {
  const r = await cdp('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true})
  if(r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)
  return r.result.value
}
async function until(fn,label) {
  const deadline=Date.now()+11000
  while(Date.now()<deadline){const result=await fn();if(result)return result;await sleep(75)}
  throw Error('Timeout: '+label)
}
async function screenshot(filename) {
  const {data}=await cdp('Page.captureScreenshot',{format:'png'})
  await fs.writeFile(path.join(root,filename),Buffer.from(data,'base64'))
}
const overview = `[...document.querySelectorAll('.overview__decks .deck')].map(e=>e.querySelector('.studio-deck__metrics > div:nth-child(3) dd')?.textContent.trim() ?? null)`
const engine = `[...document.querySelectorAll('.eos__deck[data-deck]')].map(e=>e.querySelector('.eos__meta-pitch')?.textContent.trim() ?? null)`
const ready = async (expression,expected,label) => until(async () => {
  const values = await js(expression)
  return JSON.stringify(values) === JSON.stringify(expected) && values
}, label+' '+JSON.stringify(expected))
const view = (name) => js(`[...document.querySelectorAll('.rail button')].find(button=>(${name}).test(button.getAttribute('aria-label')))?.click()`)
const viewport = (width,height) => cdp('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false})
try {
  const port = await until(async()=>{
    try {
      const line=(await fs.readFile(path.join(profile,'DevToolsActivePort'),'utf8')).split(/\r?\n/)[0]
      return /^\d{3,5}$/.test(line) && line
    } catch { return null }
  },'isolated Edge startup')
  const targets=await fetch('http://127.0.0.1:'+port+'/json/list').then(r=>r.json())
  ws=new WebSocket(targets.find(x=>x.type==='page').webSocketDebuggerUrl)
  await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j})
  ws.onmessage=e=>{
    const m=JSON.parse(e.data)
    if(m.id && pending.has(m.id)){ const cb=pending.get(m.id);pending.delete(m.id);cb(m) }
    if(m.method==='Runtime.exceptionThrown') faults.push(m.params.exceptionDetails.text)
    if(m.method==='Network.requestWillBeSent'){
      const {url,method}=m.params.request
      if(!url.startsWith(origin+'/') && !url.startsWith('data:') && url!=='about:blank') ++calls.outside
      if(method!=='GET') ++calls.writes
    }
  }
  await cdp('Page.enable');await cdp('Runtime.enable');await cdp('Network.enable')
  await viewport(1366,768)
  await cdp('Page.navigate',{url:origin+'/'})
  await until(async()=>{const ok=await js(`!!document.querySelector('.rail button[aria-label="Engine OS"]')`);return ok},'real Studio navigation')
  await view('/^(Overview|Обзор)$/')
  const actualOverview=await ready(overview,['+0.00%','-1.54%'],'Overview original A and paused B')
  await screenshot('pitch-overview-1366.png')
  await view('/^Engine OS$/')
  const actualEngine=await ready(engine,['+0.00%','-1.54%'],'Engine OS original A and paused B')
  await screenshot('pitch-engine-1366.png')

  sample=1
  const positiveEngine=await ready(engine,['+12.50%','+0.00%'],'Engine native change and center')
  await view('/^(Overview|Обзор)$/')
  const positiveOverview=await ready(overview,['+12.50%','+0.00%'],'Overview native change and center')

  sample=2
  await viewport(375,812)
  const unknownOverview=await until(async()=>{
    const v=await js(overview)
    return v.length===2 && /^(n\/a|н\/д)$/i.test(v[0]) && v[1]==='-3.75%' && v
  },'mobile Overview absent local-pair + real ProLink, duplicate ignored')
  await view('/^Engine OS$/')
  const unknownEngine=await ready(engine,['—','-3.75%'],'mobile Engine absent local pair/direct ProLink')
  sample=3
  const staleEngine=await ready(engine,['—','—'],'Engine expires combined sample age')
  assert.deepEqual(await js(`[...document.querySelectorAll('.eos__deck[data-deck]')].map(e=>e.dataset.live)`),['false','false'])
  await view('/^(Overview|Обзор)$/')
  const staleOverview=await ready(overview,[null,null],'Overview stale pitch no value')
  assert.equal(calls.writes,0)
  assert.equal(calls.outside,0)
  assert(calls.status>=4)
  assert.deepEqual(faults,[])
  const receipt={ actualOverview, actualEngine, positiveOverview, positiveEngine, unknownOverview, unknownEngine,
    staleOverview, staleEngine, viewports:[1366,375], calls, pageExceptions:faults.length, bundle:indexes[0] }
  await fs.writeFile(path.join(root,'edge-pitch-proof.json'),JSON.stringify(receipt,null,2)+'\n')
  console.log(JSON.stringify(receipt))
} finally {
  ws?.close()
  browser.kill()
  await Promise.race([ended,sleep(1000)])
  site.closeAllConnections()
  await new Promise(resolve=>site.close(resolve))
}