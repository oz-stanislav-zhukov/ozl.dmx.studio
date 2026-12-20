import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createServer as vite } from '../web/node_modules/vite/dist/node/index.js'
import vue from '../web/node_modules/@vitejs/plugin-vue/dist/index.mjs'

const root = await fs.realpath(fileURLToPath(new URL('..', import.meta.url)))
const temp = await fs.realpath(os.tmpdir())
assert.equal(path.dirname(root).toLowerCase(), temp.toLowerCase())
assert.match(path.basename(root), /^ozl-camelot-ink-intake-[a-f0-9]+$/)
const prefs = JSON.parse(await fs.readFile(new URL('./installed-060-status.json', import.meta.url), 'utf8'))
const generatedFixture=Buffer.from("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAsICAoIBwsKCQoNDAsNERwSEQ8PESIZGhQcKSQrKigkJyctMkA3LTA9MCcnOEw5PUNFSElIKzZPVU5GVEBHSEX/2wBDAQwNDREPESESEiFFLicuRUVFRUVFRUVFRUVFRUVFRUVFRUVFRUVFRUVFRUVFRUVFRUVFRUVFRUVFRUVFRUVFRUX/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAABP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AJ2AaK//2Q==","base64")
const coverPath = /^\/api\/engine-media\/cover-v1\/(?:[1-9][AB]|1[0-2][AB]|neutral)\.jpg$/
const web = path.join(root, 'web')
const html = await fs.readFile(path.join(web,'index.html'),'utf8')
// Ignore the stock vite.config.ts: its proxy targets the real Studio bridge.
const app = await vite({ root: web, configFile: false, appType: 'custom',
  plugins: [vue()], server: { middlewareMode:true, hmr:false } })
let keys = ['2A','5A']
const stripes = ['#2878b5','#4d9e47']
const writes = [], outside = [], api = [], errors = []
function status() {
  const decks = [1,2].map(deck => ({ ...prefs.decks[deck-1], deck, source:'local', sourceId:'local:'+deck,
    playing:false, stale:false, at:Date.now(), observedAgeMs:0, positionMs:12000, bpm:136 }))
  const media = keys.map((key,index) => ({ deck:index+1, sourceId:'local:'+(index+1), generation:'camelot-'+(index+1),
    ageMs:0, title:'Local test track '+(index+1), artist:'Synthetic fixture', key,
    artwork:false, waveform:false, durationMs:360000, deckColor:stripes[index] }))
  return { ...prefs, running:false, deckError:'', decksAgeMs:0, decks, deckMediaV1:{ decks:media } }
}
function json(res, body, code=200) {
  res.writeHead(code, { 'Content-Type':'application/json','Cache-Control':'no-store' }).end(JSON.stringify(body))
}
let origin
const site = http.createServer(async(req,res) => {
  if (req.socket.remoteAddress !== '127.0.0.1' || req.headers.host !== new URL(origin).host) return res.writeHead(403).end()
  if (req.method !== 'GET') { writes.push(req.method); return json(res, {},405) }
  const route = new URL(req.url,origin).pathname
  if (route.startsWith('/api/')) {
    api.push(route)
    if (route === '/api/status') return json(res,status())
    if (route === '/api/info') return json(res,{ version:'synthetic key ink' })
    if (route === '/api/profiles') return json(res,[])
    if (coverPath.test(route)) return res.writeHead(200, {'Content-Type':'image/jpeg','Cache-Control':'private, max-age=31536000, immutable'}).end(generatedFixture)
    return json(res,{},404)
  }
  if (route === '/') {
    try { return res.writeHead(200, { 'Content-Type':'text/html','Cache-Control':'no-store' })
      .end(await app.transformIndexHtml('/',html)) }
    catch { return res.end() }
  }
  return app.middlewares(req,res,()=>res.writeHead(404).end())
})
await new Promise((r,j)=>{site.once('error',j);site.listen(0,'127.0.0.1',r)})
origin='http://127.0.0.1:'+site.address().port

const profile = await fs.mkdtemp(path.join(temp,'ozl-camelot-edge-'))
const edge = path.join(process.env['ProgramFiles(x86)']||'C:/Program Files (x86)','Microsoft/Edge/Application/msedge.exe')
const browser = spawn(edge,['--headless','--disable-gpu','--disable-background-networking','--disable-component-update',
  '--disable-sync','--disable-extensions','--no-first-run','--no-default-browser-check','--no-proxy-server',
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost','--remote-debugging-address=127.0.0.1',
  '--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{windowsHide:true,stdio:'ignore'})
const closed = new Promise(r=>{browser.once('exit',r);browser.once('error',r)})
const sleep = ms=>new Promise(r=>setTimeout(r,ms))
let endpoint, ws, seq = 0
const pending = new Map()
function cmd(method, params={}) {
  return new Promise((resolve,reject)=>{
    const id=++seq
    const timer=setTimeout(()=>{pending.delete(id);reject(Error('CDP timed out: '+method))},6000)
    pending.set(id,m=>{clearTimeout(timer);m.error?reject(Error(m.error.message)):resolve(m.result)})
    ws.send(JSON.stringify({id,method,params}))
  })
}
async function js(expression) {
  const r=await cmd('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true})
  if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)
  return r.result.value
}
async function until(fn,label) {
  const end=Date.now()+12000
  while(Date.now()<end){const v=await fn();if(v)return v;await sleep(60)}
  throw Error('Timed out: '+label)
}
const viewport=(width,height)=>cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false})
const samples = String.raw`(() => [1,2].map(i=>{
  const d=document.querySelector('.eos__deck[data-deck="'+i+'"]'), k=d?.querySelector('.eos__meta-key')
  if(!k)return null
  const style=getComputedStyle(k)
  return {text:k.textContent.trim(),ink:style.color,bg:style.backgroundColor,tab:k.tabIndex,
    stripe:d.style.getPropertyValue('--eos-observed-deck-color'), width:k.getBoundingClientRect().width,
    cover:d.querySelector('[data-generated-cover]')?.getAttribute('src')}
}))()`

try {
  const [port,route] = await until(async()=>{
    try {
      const data=(await fs.readFile(path.join(profile,'DevToolsActivePort'),'utf8')).trim().split(/\r?\n/)
      return /^[1-9][0-9]{3,4}$/.test(data[0]) && /^\/devtools\/browser\/[0-9a-f-]{36}$/.test(data[1]) ? data : null
    } catch { return null }
  },'hidden Edge DevTools')
  endpoint='ws://127.0.0.1:'+port+route
  const pages=await fetch('http://127.0.0.1:'+port+'/json/list').then(r=>r.json())
  ws=new WebSocket(pages.find(t=>t.type==='page').webSocketDebuggerUrl)
  await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j})
  ws.onmessage=e=>{
    const m=JSON.parse(e.data)
    if(m.id&&pending.has(m.id)){const done=pending.get(m.id);pending.delete(m.id);done(m)}
    if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.text)
    if(m.method==='Network.requestWillBeSent'){
      const {url,method}=m.params.request
      if(!url.startsWith(origin+'/')&&!url.startsWith('data:')&&url!=='about:blank')outside.push(url)
      if(method!=='GET') writes.push(method)
    }
  }
  await cmd('Page.enable'); await cmd('Runtime.enable'); await cmd('Network.enable')
  await viewport(1366,768)
  await cmd('Page.navigate',{url:origin+'/'})
  const label='button[aria-label="Engine OS"]'
  await until(()=>js('!!document.querySelector('+JSON.stringify(label)+')'),'real Engine OS navigation')
  await js('document.querySelector('+JSON.stringify(label)+').click()')
  await until(async()=>(await js(samples))?.[0]?.text==='2A','fresh key from deck 1')
  await until(async()=>(await js(samples))?.[1]?.text==='5A','fresh key from deck 2')
  const first = await js(samples)
  assert.equal(first[0].ink,'rgb(99, 220, 203)','2A reference turquoise')
  assert.equal(first[1].ink,'rgb(255, 187, 146)','5A reference peach')
  for(const [i,row] of first.entries()){
    assert.equal(row.bg,'rgb(32, 35, 43)','neutral badge surface kept')
    assert.equal(row.stripe,stripes[i])
    assert.equal(row.tab,-1)
    assert(row.width>20)
  }
  assert.equal(first[0].cover,'/api/engine-media/cover-v1/2A.jpg','same canonical artwork key as badge')
  assert.equal(first[1].cover,'/api/engine-media/cover-v1/5A.jpg','same canonical artwork key as badge')
  const query = String.raw`(async()=>{
    const {engineKeyInk}=await import('/src/services/engineKeyInk.ts')
    const c=document.createElement('canvas');c.width=c.height=1
    const ctx=c.getContext('2d')
    const lin=x=>x/255<=.04045?x/255/12.92:((x/255+.055)/1.055)**2.4
    function lum(color){
      ctx.clearRect(0,0,1,1);ctx.fillStyle=color;ctx.fillRect(0,0,1,1)
      const [r,g,b]=ctx.getImageData(0,0,1,1).data
      return lin(r)*.2126+lin(g)*.7152+lin(b)*.0722
    }
    const all=Array.from({length:12},(_,i)=>['A','B'].map(mode=>engineKeyInk((i+1)+mode))).flat()
    const bg=lum(getComputedStyle(document.querySelector('.eos__meta-key')).backgroundColor)
    return {count:new Set(all).size,min:Math.min(...all.map(c=>(Math.max(bg,lum(c))+.05)/(Math.min(bg,lum(c))+.05))),
      invalid:[undefined,'13A','C minor','url(https://fixture.invalid/side-effect)'].map(engineKeyInk).every(x=>x===undefined)}
  })()`
  const overview=await js(query)
  assert.equal(overview.count,24)
  assert(overview.min>=4.5 && overview.invalid)
  const screenshot=await cmd('Page.captureScreenshot',{format:'png'})
  await fs.writeFile(path.join(root,'engine-camelot-dark-1366.png'),Buffer.from(screenshot.data,'base64'))
  await viewport(375,667)
  await js("document.documentElement.dataset.theme='light';true")
  const light=await js(samples)
  assert.deepEqual(light.map(x=>[x.text,x.ink,x.bg,x.stripe]),first.map(x=>[x.text,x.ink,x.bg,x.stripe]))
  assert(light.every(x=>x.width>20))
  assert((await js(query)).min>=4.5)
  keys=['','C minor']
  const unknown=await until(async()=>{const rows=await js(samples);return rows?.[0]?.text==='--'&&rows?.[1]?.text==='C minor'?rows:null},'missing/malformed key clears old ink')
  assert(unknown.every((x,i)=>x.ink==='rgb(208, 213, 223)'&&x.bg===first[i].bg&&x.stripe===stripes[i]))
  assert.deepEqual(writes,[])
  assert.deepEqual(outside,[])
  assert.deepEqual(errors,[])
  assert(api.every(route=>['/api/status','/api/info','/api/profiles'].includes(route)||coverPath.test(route)))
  console.log(JSON.stringify({pass:true,sourceOnlyViteDev:true,colors:['2A turquoise','5A peach'],distinct:overview.count,
    minimumContrast:Number(overview.min.toFixed(2)),widths:[1366,375],themes:['dark','light-shell'],
    neutralUnknown:true,sameDeckAndCoverColors:true,deviceOrOutboundTraffic:false}))
} finally {
  if(endpoint)await new Promise(ok=>{
    const cb=new WebSocket(endpoint)
    const done=()=>{clearTimeout(timer);cb.close();ok()}
    const timer=setTimeout(done,1700)
    cb.onopen=()=>cb.send(JSON.stringify({id:1,method:'Browser.close',params:{}}))
    cb.onmessage=done;cb.onerror=done;cb.onclose=done
  })
  ws?.close()
  if(browser.exitCode===null&&browser.signalCode===null)browser.kill()
  await Promise.race([closed,sleep(1200)])
  await app.close()
  await new Promise(ok=>{site.close(ok);site.closeAllConnections()})
  const actual=await fs.realpath(profile).catch(()=>'')
  if(actual&&path.dirname(actual)===temp&&path.basename(actual).startsWith('ozl-camelot-edge-')){
    await fs.rm(actual,{recursive:true,force:true,maxRetries:5,retryDelay:120}).catch(()=>{})
  }
}
