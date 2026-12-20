// Production Studio entry, fake HTTP helper and private headless profile, loopback only.
// Run from the source stage after web build: node tests/scoped-fader-smoke.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { defaultConfig } from '../web/src/services/defaults.ts'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const dist = path.join(root, 'web', 'dist')
const read = p => fs.readFile(path.join(root, p), 'utf8').then(JSON.parse)
const head = await read('profiles/bekboes-dw-8bll-18ch.json')
const spider = await read('profiles/mini-spider-show-15ch.json')
const targets = [ { universe: 1, address: 1, profile: spider.name }, { universe: 1, address: 16, profile: head.name } ]
const own = 'a'.repeat(32), token = 'd'.repeat(32)
const revision = 'test-scope-01'
let online = true, modern = true, owner = '', blockStatus = false, rejectNext = false, holdResponse, blocked = false
let actual = {}, published = {}
const writes = [], unexpected = [], errors = []
const pause = n => new Promise(resolve => setTimeout(resolve, n))
const addr = { red: 24, green: 25, blue: 26, white: 27, intensity: 22 }
const status = () => {
  const config = { ...defaultConfig(), bpm: 120, customProfiles: { [spider.name]:spider, [head.name]:head },
    patch: targets, manualChannelAudioBindings: Object.entries(published).map(([field, source]) => ({ fixture: targets[1], field, source })) }
  const testRanges = (fields) => Object.fromEntries(fields.map(field => [field, { min: 0, max: 255 }]))
  const makeRow = (fixture, hand, fields) => ({ fixture, id: '1:'+fixture.address, mode: hand?'manual':'music',
    values: Object.fromEntries(fields.map(field => [field, 73])), ranges: testRanges(fields),
    allowed: { capture: !hand, release: hand, write: hand, motion: false },
    ...(hand ? {leaseOwnerId:owner, remainingMs:20000} : {}),
    ...(fixture.address===16 ? { audio: Object.fromEntries(Object.entries(published).map(([k,source])=>[k,{source,phase:'tracking'}])) } : {}) })
  return { running:true, error:'', config, capabilities:{fixtureManual:1}, patchRevision:revision,
    fixtureManualV1: { manualChannelAudio:1, ...(modern?{manualAudioSourceCommit:1}:{}), isolatedLightBytes:true,
      fixtures:[makeRow(targets[0],false,['intensity','led1','led2','led3','led4','led5','led6','led7','led8']),
                makeRow(targets[1],!!owner,['intensity','red','green','blue','white'])] },
    profiles: { [head.name]:head.channels.map(c=>c.label),[spider.name]:spider.channels.map(c=>c.label) },
    frames:{ '1':Array(512).fill(73) }, clock:{ playing:false,beat:0,bpm:120,source:'internal' } }
}
const server = createServer(async(req,res)=>{
  const route = new URL(req.url,'http://127.0.0.1').pathname
  const json = (v,code=200) => {res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(v))}
  if(route==='/api/status')return online?json(status()):json({error:'offline test'},503)
  if(route==='/api/profiles')return json([spider,head])
  if(route==='/api/info')return json({version:'mock',sshHost:'',webAddress:'',tunnelPort:''})
  if(route==='/api/action'){
    let text='';for await(const chunk of req)text+=chunk
    const q=JSON.parse(text)
    if(q.action==='fixture-manual'){
      if(q.op==='takeover'&&q.fixture.address===16){owner=own;return json({applied:true,fixture:q.fixture,patchRevision:revision,mode:'manual',leaseToken:token,leaseOwnerId:owner,leaseMs:20000})}
      if(q.op==='update'&&q.leaseToken===token&&JSON.stringify(q.values)==='{}'){
        return json({applied:true,fixture:q.fixture,patchRevision:revision,mode:'manual',leaseOwnerId:owner,leaseMs:20000})
      }
    }
    if(q.action==='fixture-manual-source'){
      writes.push(q)
      if (rejectNext) {rejectNext=false;return json({error:'simulated atomic save failure'},409)}
      if (!owner || q.leaseToken!==token || q.patchRevision!==revision || q.fixture?.address!==16 || !(q.field in addr) || q.before!==(actual[q.field]??'manual'))return json({error:'stale CAS'},409)
      if (blocked) {await new Promise(r=>{holdResponse=r});return json({error:'absent client'},409)}
      if (q.source==='manual') delete actual[q.field];else actual[q.field]=q.source
      if(!blockStatus) published={...actual}
      return json({applied:true,fixture:q.fixture,patchRevision:revision,leaseOwnerId:owner,field:q.field,source:q.source})
    }
    unexpected.push(q.action);return json({error:'unexpected action'},400)
  }
  if(route.startsWith('/api/'))return json({},404)
  const file=route==='/'?'index.html':/^\/assets\/[a-zA-Z0-9_.-]+$/.test(route)?route.slice(1):null
  if(!file){res.writeHead(404).end();return}
  try { const buf=await fs.readFile(path.join(dist,file));res.writeHead(200,{'Content-Type':{'.html':'text/html','.js':'text/javascript','.css':'text/css','.woff2':'font/woff2','.woff':'font/woff'}[path.extname(file)]??'application/octet-stream'});res.end(buf) } catch {res.writeHead(404).end()}
})
await new Promise(r=>server.listen(0,'127.0.0.1',r))
const origin='http://127.0.0.1:'+server.address().port
const profile=await fs.mkdtemp(path.join(root,'qa-browser-'))
const edge=path.join(process.env['ProgramFiles(x86)']??'C:/Program Files (x86)','Microsoft/Edge/Application/msedge.exe')
const child=spawn(edge,['--headless','--disable-gpu','--disable-background-networking','--disable-component-update','--disable-sync',
  '--disable-extensions','--no-first-run','--disable-breakpad','--disable-domain-reliability','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
  '--remote-debugging-address=127.0.0.1','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{windowsHide:true,stdio:'ignore'})
let socket, seq=0
const pending=new Map()
async function until(test,tag){for(let n=0;n<125;n++){if(await test())return;await pause(60)}throw Error('Timed out: '+tag)}
function cdp(method,params={}){return new Promise((resolve,reject)=>{const id=++seq;pending.set(id,m=>m.error?reject(Error(JSON.stringify(m.error))):resolve(m.result));socket.send(JSON.stringify({id,method,params}))})}
async function js(expr){const r=await cdp('Runtime.evaluate',{expression:expr,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description??'exception');return r.result.value}
const q=s=>'document.querySelector('+JSON.stringify(s)+')'
const see=s=>until(()=>js('!!'+q(s)),s)
const click=s=>js(q(s)+'.click()')
const choose=async(n,label)=>{
  await click('[data-testid="manual-source-'+n+'"]')
  await see('[role=listbox]')
  await js('Array.from(document.querySelectorAll("[role=option]")).find(x=>x.textContent.trim()==='+JSON.stringify(label)+').click()')
}
const state=n=>'[data-address="'+n+'"] .manual-channel-bank__source-state'
const text=n=>js(q(state(n))+'?.textContent.trim()')
const phase=(n,source)=>see('[data-address="'+n+'"] [data-audio-source="'+source+'"]')
const store='document.querySelector("#app").__vue_app__.config.globalProperties.$pinia._s.get("show")'
let browserPort
try{
  await until(async()=>{try{browserPort=(await fs.readFile(path.join(profile,'DevToolsActivePort'),'utf8')).split(/\r?\n/)[0];return browserPort}catch{return false}},'isolated browser')
  const pages=await fetch('http://127.0.0.1:'+browserPort+'/json/list').then(r=>r.json())
  socket=new WebSocket(pages.find(p=>p.type==='page').webSocketDebuggerUrl)
  await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject})
  socket.onmessage=e=>{const m=JSON.parse(e.data);if(pending.has(m.id)){pending.get(m.id)(m);pending.delete(m.id)}if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.text)}
  await cdp('Runtime.enable');await cdp('Network.enable');await cdp('Network.setBlockedURLs',{urls:['https://*']})
  await cdp('Page.navigate',{url:origin});await see('.rail button[aria-label="Ручной DMX"]')
  await click('.rail button[aria-label="Ручной DMX"]');await see('.manual-fixtures__item:has([title="BEKBOES DW-8BLL 18CH"])')
  await click('.manual-fixtures__item:has([title="BEKBOES DW-8BLL 18CH"])')
  await see('[data-testid="manual-source-24"]')
  await click('[data-op=takeover]');await see('[data-owner=manual-self]')
  modern=false;await until(()=>js(store+'.status.fixtureManualV1.manualAudioSourceCommit === undefined'),'old helper')
  await click('[data-testid="manual-source-24"]');await see('[role=listbox]')
  assert.equal(await js('Array.from(document.querySelectorAll("[role=option]")).some(x=>x.textContent.includes("Удары"))'),false)
  await js('window.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape"}))')
  modern=true;await until(()=>js(store+'.status.fixtureManualV1.manualAudioSourceCommit===1'),'new helper')
  await js(store+'.draft.bpm=159');blockStatus=true
  await choose(24,'Низкие');await until(()=>writes.length===1,'red scoped post')
  assert.match(await text(24),/Сохраняется/)
  await choose(25,'Средние');await until(()=>writes.length===2,'green independent post')
  assert.match(await text(25),/Сохраняется/);assert.match(await text(24),/Сохраняется/)
  assert.equal(published.red,undefined);published={...actual};blockStatus=false
  await phase(24,'bass');await phase(25,'mid');await until(async()=>!(await text(24)).includes('Сохраняется'),'confirmed poll')
  assert.equal(await js(store+'.draft.bpm'),159);assert.equal(await js(store+'.status.config.bpm'),120)
  assert.equal(await js(q('[data-address="26"] input[type=range]')+'.disabled'),false)
  await choose(26,'Удары');await phase(26,'hit');await until(()=>writes.length===3,'true hit')
  rejectNext=true;await choose(24,'Высокие');await until(async()=>(await text(24))?.includes('Не подтверждено'),'failed save');assert.equal(published.red,'bass')
  await choose(24,'Высокие');await phase(24,'high');assert.equal(writes.length,5)
  await choose(24,'Вручную');await until(()=>js(q('[data-address="24"] input[type=range]')+'.disabled===false'),'return hand control')
  assert.equal(writes.length,6);assert.equal(published.green,'mid');assert.equal(published.blue,'hit')
  for(const n of [16,17,18,19,20,21,23,28,29,30,31,32,33])assert.equal(await js('!!'+q('[data-testid="manual-source-'+n+'"]')),false,'restricted slot '+n)
  for(const w of writes)assert.deepEqual(Object.keys(w).sort(),['action','before','field','fixture','leaseToken','patchRevision','source'].sort())
  blocked=true;await choose(27,'Удары');await until(()=>typeof holdResponse==='function','in flight')
  online=false;await until(()=>js(store+'.connected===false'),'disconnect');holdResponse();online=true
  await until(()=>js(store+'.connected===true'),'reconnect');await pause(500)
  assert.equal(writes.length,7);assert.equal(published.white,undefined);assert.deepEqual(unexpected,[])
  assert.deepEqual(errors,[])
  console.log('PASS real production Studio UI: two independent fader commits concurrently; pending until device status; masked old capability; hit; atomic failure/retry; hand-off; adjacent draft preserved; disconnect/reconnect never replays; no configure or hardware output.')
}finally{
  holdResponse?.();if(socket?.readyState===WebSocket.OPEN){await cdp('Browser.close').catch(()=>{});socket.close()}
  if(child.exitCode===null&&!child.killed)child.kill();server.closeAllConnections();server.close()
}
