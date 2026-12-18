import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'

const [baselineArg, candidateArg, proof] = process.argv.slice(2)
const baseline = await fs.realpath(baselineArg)
const candidate = candidateArg === '-' ? null : await fs.realpath(candidateArg)
await fs.mkdir(proof, { recursive:true })
const tmp = await fs.realpath(os.tmpdir())
const profile = await fs.mkdtemp(path.join(tmp, 'studio-optics-qa-'))
const servers = []
const attempts = []
const runtime = []
const allowedOrigins = new Set()
const measured = JSON.parse(await fs.readFile(new URL('../profiles/bekboes-dw-8bll-18ch.json',import.meta.url),'utf8'))
const fixture = {profile:measured.name, universe:1,address:16,x:.72,y:.5,motionEnabled:false}
let phase = 'auto'
const good = {
  running:true, profiles:{ 'LED Par':['dimmer','red','green','blue'], [measured.name]:measured.channels.map(c=>c.source) },
  capabilities:{motorParking:1,customProfiles:1,studioAuto:1},
  studioAutoV1:{enabled:true},frames:{'1':Array(512).fill(0)},
  config:{
    outputs:[{ protocol:'ftdi', universe:1, device:'/dev/ttyUSB0' }],
    studioAuto:true, showLasers:true, showYellowStrobe:true, customProfiles:{[measured.name]:measured},
    patch:[{ profile:'LED Par', universe:1, address:1, x:.28, y:.5 }, fixture],
    intensity:120, red:224, green:177, blue:255, white:20,
    pan:32768, tilt:32768, width:10000, height:11000, bpm:128, speed:4,
    phraseBeats:0, effect:'Circle', followDeck:true, midiClock:false,
    smokeArmed:false, smokeLevel:0, smokeInterval:30, smokeDuration:2,
  },
}
const mime = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.svg':'image/svg+xml',
  '.woff2':'font/woff2', '.woff':'font/woff' }
async function listen(dist) {
  const s = createServer(async (req,res) => {
    function send(type, text, code=200) { res.writeHead(code,{ 'Content-Type':type, 'Cache-Control':'no-store' }); res.end(text) }
    function json(value, code=200) { send('application/json',JSON.stringify(value),code) }
    try {
      if (req.method!=='GET') { attempts.push(req.method+' '+ req.url); return json({},405) }
      if (req.url==='/api/status') {
        if (phase==='offline') return json({error:'QA controller offline'},503)
        const status=structuredClone(good)
        if(phase==='manual'){ status.config.studioAuto=false; status.studioAutoV1.enabled=false; status.frames['1'][31]=47 }
        if(phase==='no-frame') delete status.frames
        if(phase==='conflict') status.frames['1'][28]=8
        if(phase==='unknown') delete status.studioAutoV1
        return json(status)
      }
      if (req.url==='/api/info') return json({version:'offline headings QA'})
      if (req.url==='/api/profiles') return json([])
      if (req.url==='/api/connection') return json({error:'offline'},503)
      const pathname=new URL(req.url,'http://127.0.0.1').pathname
      const rel=pathname==='/'?'index.html':/^\/assets\/[A-Za-z0-9_.-]+$/.test(pathname)?pathname.slice(1):null
      if (!rel) return json({},404)
      const file=await fs.realpath(path.join(dist,rel))
      if (![dist,path.join(dist,'assets')].includes(path.dirname(file))) return json({},404)
      return send(mime[path.extname(file)]??'application/octet-stream',await fs.readFile(file))
    } catch { if (!res.headersSent) return json({},404) }
  })
  servers.push(s)
  await new Promise((resolve,reject) => { s.once('error',reject); s.listen(0,'127.0.0.1',resolve) })
  const origin='http://127.0.0.1:'+s.address().port
  allowedOrigins.add(origin)
  return origin
}

const before=await listen(baseline)
const after=candidate ? await listen(candidate) : null
const edge=process.env.OZL_QA_EDGE||path.join(process.env['ProgramFiles(x86)']||'C:/Program Files (x86)','Microsoft/Edge/Application/msedge.exe')
const browser=spawn(edge,[
  '--headless','--disable-gpu','--disable-extensions','--disable-sync','--disable-background-networking','--disable-component-update',
  '--no-first-run','--no-default-browser-check','--no-proxy-server',
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost',
  '--remote-debugging-address=127.0.0.1','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank',
],{windowsHide:true,stdio:'ignore'})
const exited=new Promise(resolve=>browser.once('exit',resolve))
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
let ws, id=0
const pend=new Map()
async function until(predicate,label) {
  for(const end=Date.now()+6500;Date.now()<end;await wait(40)) if(await predicate()) return
  throw Error('Timed out: '+label)
}
function cdp(method,params={}){
  return new Promise((resolve,reject)=>{
    const key=++id
    const timer=setTimeout(()=>{pend.delete(key);reject(Error('CDP timeout: '+method))},6000)
    pend.set(key,msg=>{clearTimeout(timer);msg.error?reject(Error(msg.error.message)):resolve(msg.result)})
    ws.send(JSON.stringify({id:key,method,params}))
  })
}
async function js(expression){
  const result=await cdp('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true})
  if(result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description||result.exceptionDetails.text)
  return result.result.value
}
const viewport=(width,height)=>cdp('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false})
const form=sel=>'document.querySelector('+JSON.stringify(sel)+')'
const selectors={ rail:'.rail__btn[aria-label="Ручной DMX"],.rail__btn[aria-label="Manual DMX"]',
  fixture:'.manual-fixtures__item[aria-current],.manual-fixtures__item', tested:'.manual-channel-bank__row[data-address="28"]' }
async function prepare(origin,theme='default',width=1366,lang='ru'){
  await viewport(width,width<500?680:770)
  await cdp('Page.navigate',{url:origin+'/'})
  await until(()=>js('location.origin==='+JSON.stringify(origin)+'&&!!document.querySelector("nav.rail")'),'app render')
  await js(`localStorage.setItem('ozldmx.appearance.migrated','0.5.2-ny27');
    localStorage.setItem('ozldmx.appearance',JSON.stringify({theme:${JSON.stringify(theme)},lang:${JSON.stringify(lang)},
    reduceMotion:false,materialClick:false,sidebar:false}));true`)
  await cdp('Page.reload')
  await until(()=>js('!!'+form(selectors.rail)+'&&(document.documentElement.dataset.theme??"default")==='+JSON.stringify(theme)),'fixture rail theme')
  await js(form(selectors.rail)+'.click()')
  await until(()=>js('document.querySelectorAll(".manual-fixtures__item").length===2'),'two fixture buttons')
  await js(`document.querySelector('.manual-fixtures__item:has([title="BEKBOES DW-8BLL 18CH"])').click()`)
  await until(()=>js('!!'+form(selectors.tested)),'BEK optical rows')
  await js('document.fonts.ready.then(()=>true)')
  await js(`${form('[data-address="30"]')}.scrollIntoView({block:"center"})`)
  await cdp('Input.dispatchMouseEvent',{type:'mouseMoved',x:160,y:20})
  await wait(200)
}
function view(){
  const result={}
  const flat = el=>el?.textContent.trim()??''
  for(const address of [18,19,23,28,29,30,31,32,33]){
    const row=document.querySelector('.manual-channel-bank__row[data-address="'+address+'"]')
    const label=row.querySelector('.manual-channel-bank__identity label')
    const lock=row.querySelector('.manual-channel-bank__locked')
    const actual=row.querySelector('.manual-channel-bank__actual')
    const r=row.getBoundingClientRect(), a=actual.getBoundingClientRect()
    result[address]={
      label:flat(label),title:label.title,why:flat(lock),reason:lock?.title,state:lock?.dataset.opticsState,
      frame:flat(actual),controls:row.querySelectorAll('button,input,select').length,fullyVisible:label.scrollWidth<=label.clientWidth+1,
      rect:{top:r.top,bottom:r.bottom,left:r.left,right:r.right},byteRight:a.right,
    }
  }
  return result
}
const current=()=>js('('+view+')()')
async function shot(label,width){
  const result=await current()
  const a=result[28].rect,b=result[32].rect
  const roundedTop=Math.max(0,Math.floor(a.top)-6)
  const left=Math.max(0,Math.floor(a.left)-4)
  const clip={x:left,y:roundedTop,width:Math.min(width-left,Math.ceil(a.right-left)+4),
    height:Math.min(width<500?680:770,Math.ceil(b.bottom)+6)-roundedTop,scale:1}
  const image=await cdp('Page.captureScreenshot',{format:'png',clip,captureBeyondViewport:false})
  await fs.writeFile(path.join(proof,label+'.png'),Buffer.from(image.data,'base64'))
}
try {
  let port
  await until(async()=>{
    try{port=(await fs.readFile(path.join(profile,'DevToolsActivePort'),'utf8')).split(/\r?\n/)[0];return !!port}catch{return false}
  },'Edge start')
  const pages=await fetch('http://127.0.0.1:'+port+'/json/list').then(r=>r.json())
  ws=new WebSocket(pages.find(p=>p.type==='page').webSocketDebuggerUrl)
  await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject})
  ws.onmessage=event=>{
    const value=JSON.parse(event.data)
    if(value.id&&pend.has(value.id)){pend.get(value.id)(value);pend.delete(value.id)}
    if(value.method==='Runtime.exceptionThrown') runtime.push(value.params.exceptionDetails.text)
    if(value.method==='Fetch.requestPaused'){
      const {requestId,request}=value.params
      const origin=new URL(request.url).origin
      const allowed=allowedOrigins.has(origin)
      if(!allowed) attempts.push('foreign request')
      void cdp(allowed?'Fetch.continueRequest':'Fetch.failRequest',allowed?{requestId}:{requestId,errorReason:'BlockedByClient'}).catch(()=>{})
    }
  }
  await cdp('Page.enable')
  await cdp('Runtime.enable')
  await cdp('Fetch.enable',{patterns:[{urlPattern:'http*://*'}]})
  await prepare(before)
  const addresses=[28,29,30,31,32]
  const old=await current()
  for(const address of addresses){
    assert.match(old[address].label,/armed music accents/)
    assert.equal(old[address].why,'Защищённый канал')
    assert.equal(old[address].frame,'0')
    assert.equal(old[address].controls,0)
  }
  await shot('before-ru-1366',1366)
  const proofStates={before:old}
  for(const [theme,width,lang] of [['default',1366,'ru'],['light',375,'en'],['default',320,'ru']]){
    await prepare(after,theme,width,lang)
    await until(async()=>(await current())[28].state==='auto-off','applied auto')
    const active=await current()
    for(const address of addresses){
      const row=active[address]
      assert(!row.label.includes('armed')&&!row.title.includes('armed'))
      assert.equal(row.why,lang==='ru'?'Выключен Студией':'Off in Studio Auto')
      assert.equal(row.frame,'0')
      assert.equal(row.controls,0)
      assert(row.fullyVisible,'channel name must wrap instead of hiding its number')
      assert(row.rect.left>=0&&row.byteRight<=width+.5&&row.rect.right<=width+.5)
    }
    assert.equal(active[28].label,lang==='ru'?'Красный лазер 1':'Red laser 1')
    assert.equal(active[32].label,lang==='ru'?'Скорость жёлтого строба':'Yellow strobe speed')
    for(const address of [18,19,23,33]){
      assert.equal(active[address].label,old[address].label)
      assert.equal(active[address].state,undefined)
      assert.equal(active[address].controls,old[address].controls)
    }
    await shot('after-'+lang+'-'+width,width)
    proofStates['after_'+lang+'_'+width]=active
  }
  await prepare(after)
  phase='manual'
  await until(async()=>(await current())[32].state==='protected','manual protected state')
  const manual=await current()
  assert.equal(manual[32].why,'Защищённый канал')
  assert.equal(manual[32].frame,'47')
  assert.equal(manual[32].controls,0)
  proofStates.manual=manual
  phase='no-frame'
  await until(async()=>(await current())[28].state==='auto-no-frame','no frame')
  const noFrame=await current()
  assert.equal(noFrame[28].why,'Нет кадра')
  assert.equal(noFrame[28].frame,'—')
  proofStates.noFrame=noFrame
  phase='conflict'
  await until(async()=>(await current())[29].state==='auto-conflict','readback conflict')
  const conflict=await current()
  assert.equal(conflict[29].why,'Кадр не совпадает')
  assert.equal(conflict[29].frame,'8')
  assert.equal(conflict[28].state,'auto-off')
  await shot('after-conflict-ru-1366',1366)
  proofStates.conflict=conflict
  phase='offline'
  await until(async()=>(await current())[28].state==='mode-unknown','stale policy')
  assert.equal((await current())[28].frame,'—')
  proofStates.offline=await current()
  phase='unknown'
  await until(async()=>(await current())[28].frame==='0','no confirmed effective mode from new status')
  assert.equal((await current())[28].why,'Режим не подтверждён')
  proofStates.unknown=await current()
  await fs.writeFile(path.join(proof,'optics-proof.json'),JSON.stringify(proofStates,null,2)+'\n')
  assert.deepEqual(attempts,[])
  assert.deepEqual(runtime,[])
  console.log('PASS real Edge, original labels reproduced, 028–032 verified Studio Auto/no-frame/mismatch/manual/unknown, RU/EN dark/light desktop and mobile; no write or outside-loopback request.')
} finally {
  if(ws?.readyState===1)await cdp('Browser.close').catch(()=>{})
  ws?.close()
  browser.kill()
  for(const server of servers){server.closeAllConnections();server.close()}
  await Promise.race([exited,wait(1200)])
  const verified=await fs.realpath(profile).catch(()=>'')
  if(verified&&path.dirname(verified)===tmp&&/^studio-optics-qa-[a-z0-9]+$/i.test(path.basename(verified))){
    await fs.rm(verified,{recursive:true,force:true,maxRetries:3,retryDelay:200}).catch(()=>{})
  }
}
