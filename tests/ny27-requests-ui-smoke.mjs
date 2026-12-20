// Browser smoke for the real Studio view, with generated audio and no Numark/site access.
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { taggedWave } from './ny27-requests-fixtures.mjs'

if (!process.argv[2]) throw Error('Usage: node tests/ny27-requests-ui-smoke.mjs <isolated Vite dist> [screens dir]')
const dist = await fs.realpath(process.argv[2])
const tmp = await fs.realpath(os.tmpdir())
const work = await fs.mkdtemp(path.join(tmp, 'ozl-ny27-req-'))
const profile = path.join(work, 'profile'), download = path.join(work, 'downloads')
const music = path.join(work, 'Private test music')
await fs.mkdir(path.join(music, 'Scene 1'), { recursive:true })
await fs.mkdir(download)
await Promise.all([
  fs.writeFile(path.join(music, 'Scene 1', 'Extended.wav'), taggedWave('The Horizon (Extended Mix)', 'Zoe Nova')),
  fs.writeFile(path.join(music, 'Scene 1', 'Edit.wav'), taggedWave('The Horizon (Radio Edit)', 'Zoe Nova')),
  fs.writeFile(path.join(music, 'Other Music - Drift.wav'), taggedWave()),
  fs.writeFile(path.join(music, 'unreadable.mp3'), 'test fixture: not audio'),
])

const calls = [], blocked = []
const types = { '.html':'text/html', '.css':'text/css', '.js':'application/javascript', '.woff':'font/woff', '.woff2':'font/woff2' }
const server = createServer(async (req, res) => {
  const route = new URL(req.url, 'http://127.0.0.1').pathname
  function json(data, code=200) {
    res.writeHead(code, {'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify(data))
  }
  if (req.method !== 'GET') { calls.push({ route, method:req.method }); return json({error:'blocked in smoke'},405) }
  if (route === '/api/status') return json({error:'test mock: offline'},503)
  if (route === '/api/profiles') return json([])
  if (route === '/api/info') return json({version:'test'})
  if (route.startsWith('/api/')) { calls.push({route, method:req.method}); return json({error:'unexpected api'},404) }
  const rel = route === '/' ? 'index.html' : /^\/assets\/[a-zA-Z0-9_.-]+$/.test(route) ? route.slice(1) : null
  if (!rel) { res.writeHead(404).end(); return }
  try {
    const body = await fs.readFile(path.join(dist, rel))
    res.writeHead(200, {'Content-Type':types[path.extname(rel)] || 'application/octet-stream'}).end(body)
  } catch { res.writeHead(404).end() }
})
await new Promise((resolve,reject) => {server.on('error',reject);server.listen(0,'127.0.0.1',resolve)})
const origin = 'http://127.0.0.1:' + server.address().port
const edge = process.env.EDGE_PATH || path.join(process.env['ProgramFiles(x86)'] || 'C:/Program Files (x86)','Microsoft/Edge/Application/msedge.exe')
const child = spawn(edge, [
  '--headless','--disable-gpu','--disable-background-networking','--disable-component-update',
  '--disable-extensions','--disable-sync','--no-first-run','--no-proxy-server',
  '--remote-debugging-address=127.0.0.1','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank',
],{windowsHide:true,stdio:'ignore'})
const exit = new Promise(resolve => { child.once('exit',resolve); child.once('error',resolve) })
const errors = []
child.on('error', e => errors.push(e.message))
const sleep = ms => new Promise(resolve => setTimeout(resolve,ms))
let socket, serial=0
const waiting = new Map()
function send(method, params={}) {
  return new Promise((resolve,reject) => {
    const id = ++serial, timer=setTimeout(()=>{waiting.delete(id);reject(Error('CDP timeout: '+method))},8000)
    waiting.set(id, result => {clearTimeout(timer);result.error ? reject(Error(result.error.message)) : resolve(result.result)})
    socket.send(JSON.stringify({id,method,params}))
  })
}
async function js(expression) {
  const result = await send('Runtime.evaluate',{expression,returnByValue:true})
  if(result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text)
  return result.result.value
}
async function until(check, label, timeout=10000) {
  for(const deadline=Date.now()+timeout;Date.now()<deadline;) {
    const value = await check()
    if(value) return value
    await sleep(60)
  }
  throw Error('Timed out: '+label)
}
const $ = selector => 'document.querySelector('+JSON.stringify(selector)+')'
const exists = selector => until(()=>js('!!'+$(selector)),selector)
const click = selector => js($(selector)+'.click()')
const qs = key => '[data-query-'+key+']'
const input = (key,value) => js($(qs(key))+'.value='+JSON.stringify(value)+';'+$(qs(key))+".dispatchEvent(new Event('input',{bubbles:true}))")
const queueRows = '[data-staged] > li'
async function viewport(width,height) {
  await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false})
}
async function snap(name) {
  if(!process.argv[3]) return
  const png=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false})
  await fs.mkdir(process.argv[3],{recursive:true})
  await fs.writeFile(path.join(process.argv[3],name),Buffer.from(png.data,'base64'))
}

try {
  const port=await until(async()=>{try{return (await fs.readFile(path.join(profile,'DevToolsActivePort'),'utf8')).split(/\r?\n/)[0]}catch{return null}},'Edge CDP')
  const pages=await fetch('http://127.0.0.1:'+port+'/json/list').then(r=>r.json())
  socket=new WebSocket(pages.find(p=>p.type==='page').webSocketDebuggerUrl)
  await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject})
  socket.onmessage=e=>{
    const msg=JSON.parse(e.data)
    if(waiting.has(msg.id)){waiting.get(msg.id)(msg);waiting.delete(msg.id)}
    if(msg.method==='Runtime.exceptionThrown')errors.push(msg.params.exceptionDetails.text)
    if(msg.method==='Network.requestWillBeSent'){
      const url=msg.params.request.url
      if(!url.startsWith(origin+'/')&&!url.startsWith('blob:'+origin+'/')&&!/^(data:|about:blank$)/.test(url))blocked.push(url)
    }
  }
  await send('Page.enable');await send('DOM.enable');await send('Runtime.enable');await send('Network.enable')
  await send('Network.setBlockedURLs',{urls:['https://*']})
  await send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:download})
  await viewport(1366,768)
  await send('Page.navigate',{url:origin})
  const nav = '.rail__btn[aria-label="Заказы NY27"]'
  await exists(nav);await click(nav);await exists('[data-unavailable]')
  assert(await js($('[data-search]')+'.disabled'))
  assert(await js($('[data-export]')+'.disabled'))
  const admin='.studio-ny27 a[target="_blank"]'
  assert.deepEqual(await js('['+$(admin)+'.href,'+$(admin)+'.rel]'),['https://ny27.ozliginus.com/admin','noopener noreferrer'])
  assert.equal(await js('!!'+$('[data-engine-send]')),false,'production has no Console adapter')

  const { root } = await send('DOM.getDocument')
  const { nodeId } = await send('DOM.querySelector',{nodeId:root.nodeId,selector:'[data-ny27-requests] input[webkitdirectory]'})
  assert(nodeId)
  await send('DOM.setFileInputFiles',{nodeId,files:[music]})
  await until(()=>js($('.ny27-requests__source-line')+"?.innerText.includes('3')"),'real folder indexing')
  await input('title','The Horizon');await input('artist','Zoe Nova');await input('version','Extended Mix')
  assert.equal(await js('!!'+$('[data-match]')),false,'typing does not search without explicit submit')
  await js($(qs('version'))+'.focus()')
  assert.equal(await js($('[data-search]')+'.disabled'),false,'search button enabled after entering query')
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',text:'\r',unmodifiedText:'\r',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13})
  await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13})
  await exists('[data-match="exact"]')
  assert((await js($('[data-match="exact"]')+'.innerText')).includes('Extended.wav'))
  assert((await js($('[data-match="similar"]')+'.innerText')).includes('Edit.wav'))
  await click('[data-match="exact"] [data-add]')
  await exists(queueRows)
  assert(await js($('[data-match="exact"] [data-add]')+'.disabled'))
  assert(await js($('[data-choose]')+'.disabled'))
  await click('.rail__btn[aria-label="Обзор"]');await click(nav);await exists(queueRows)
  await exists('[data-match="exact"]')
  await click('[data-engine-prepare] summary')
  assert((await js($('[data-engine-prepare]')+'.innerText')).includes('Wi-Fi Drop'))
  assert.equal(await js('!!'+$('[data-engine-send]')),false)
  await snap('ny27-requests-1366.png')

  await click('[data-export]')
  const m3u=await until(()=>fs.readFile(path.join(download,'NY27 Requests.m3u8'),'utf8').catch(()=>null),'actual browser download')
  assert(m3u.includes('#PLAYLIST:NY27 Requests'))
  assert(m3u.includes('./Scene 1/Extended.wav'))
  for(const bad of ['Edit.wav','Other Music','Private test music',work,'http:', 'file:'])assert(!m3u.includes(bad))
  assert.equal(await js("JSON.stringify(localStorage).includes('Private test music') || JSON.stringify(sessionStorage).includes('Extended.wav')"),false)
  assert((await js($('.ny27-requests__feedback')+'.innerText')).includes('На пульт ничего не отправлено'))
  await click('[data-remove]')
  assert(await js($('[data-export]')+'.disabled'))

  await input('title','Definitely absent');await input('artist','Not Here');await input('version','')
  await click('[data-search]');await exists('[data-no-match]')
  await viewport(375,667)
  assert(await js("document.querySelector('[data-ny27-requests]').getBoundingClientRect().right <= innerWidth+1"))
  assert(await js("document.querySelector('[data-query-title]').getBoundingClientRect().right <= innerWidth+1"))
  await snap('ny27-requests-375.png')
  assert.deepEqual(errors,[]);assert.deepEqual(calls,[]);assert.deepEqual(blocked,[])
  console.log('PASS local NY27 Studio: real folder, 3 valid/1 unreadable, explicit search with exact/alternative, preserved staging across tabs, actual M3U8, EngineX manual-only, no auth/network writes, 1366x768 and 375x667')
} catch (error) {
  if (socket?.readyState === WebSocket.OPEN) {
    await snap('ny27-requests-failure.png').catch(()=>{})
    const current = await js("document.querySelector('[data-ny27-requests]')?.innerText").catch(()=>null)
    if (current) console.error(current)
  }
  throw error
} finally {
  if(socket?.readyState===WebSocket.OPEN){await send('Browser.close').catch(()=>{});socket.close()}
  await Promise.race([exit,sleep(1200)])
  if(child.exitCode===null&&!child.killed)child.kill()
  server.closeAllConnections();server.close()
  const checked=await fs.realpath(work).catch(()=>'')
  if(checked&&path.dirname(checked)===tmp&&/^ozl-ny27-req-[a-z0-9]+$/i.test(path.basename(checked))){
    await fs.rm(checked,{recursive:true,force:true,maxRetries:4,retryDelay:200}).catch(()=>{})
  }
}
