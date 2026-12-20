// Usage: node tests/engine-media-ui-smoke.mjs <isolated Vite dist> [screenshot-folder]
// Uses a private loopback fixture and an isolated Edge profile; never contacts Numark.
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { deflateSync } from 'node:zlib'
import { checkMasterMixMotion } from './master-mix-motion-check.mjs'

const dist=await fs.realpath(process.argv[2] ?? 'web/dist')
const screenshots=process.argv[3] ? path.resolve(process.argv[3]) : null
if(screenshots) await fs.mkdir(screenshots,{recursive:true})
const template=JSON.parse(await fs.readFile(new URL('./installed-060-status.json',import.meta.url),'utf8'))
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
async function until(fn,timeout=10000) {
  for(const end=Date.now()+timeout;Date.now()<end;) { const value=await fn();if(value)return value;await sleep(80) }
  throw Error('Timed out: '+String(fn).slice(0,120))
}
function crc32(input){
  let crc=0xffffffff
  for(const b of input){crc^=b;for(let i=0;i<8;i++)crc=(crc>>>1) ^ ((crc&1)?0xedb88320:0)}
  return (crc^0xffffffff)>>>0
}
function chunk(name,bytes){
  const data=Buffer.concat([Buffer.from(name),bytes]),head=Buffer.alloc(4),tail=Buffer.alloc(4)
  head.writeUInt32BE(bytes.length);tail.writeUInt32BE(crc32(data))
  return Buffer.concat([head,data,tail])
}
const ihdr=Buffer.from([0,0,0,1,0,0,0,1,8,2,0,0,0])
const cover=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ihdr),chunk('IDAT',deflateSync(Buffer.from([0,9,180,70]))),chunk('IEND',Buffer.alloc(0))])
const generatedFixture=Buffer.from("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAsICAoIBwsKCQoNDAsNERwSEQ8PESIZGhQcKSQrKigkJyctMkA3LTA9MCcnOEw5PUNFSElIKzZPVU5GVEBHSEX/2wBDAQwNDREPESESEiFFLicuRUVFRUVFRUVFRUVFRUVFRUVFRUVFRUVFRUVFRUVFRUVFRUVFRUVFRUVFRUVFRUVFRUX/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAABP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AJ2AaK//2Q==","base64")
const bins=Buffer.alloc(1200*3)
for(let i=0;i<1200;i++){bins[i*3]=120+i%53;bins[i*3+1]=90+i%27;bins[i*3+2]=60+i%32}
const media=[{deck:1,sourceId:'local:1',generation:'media_a',title:'Fixture Track A',artist:'Fixture Artist',key:'5A',durationMs:60000,ageMs:0,artwork:true,waveform:true}]
const longTitle='Fixture Track A with a long title for scrolling, keeping all deck controls anchored. '.repeat(2).trim()
const longArtist='First Fixture Artist, Second Fixture Artist, Third Fixture Artist, Fourth Fixture Artist, Fifth Fixture Artist, Sixth Fixture Artist, Seventh Fixture Artist'
const assetA={version:1,deck:1,sourceId:'local:1',generation:'media_a',durationMs:60000,binsPerSecond:20,encoding:'uint8',bands:bins.toString('base64')}
let mode='none', nonReads=0, heldOldRequests=0
let mixAudio
let mixOnline = true
let mixQueue = []
const liveMix={enabled:true,available:true,state:'active',ageMs:0,level:.83,dbFS:-12.3,bass:.55,mid:.64,high:.53,hit:.56}
let releaseInitial
const initialGate=new Promise(r=>{releaseInitial=r})
const requested=[]
function status(){
  const s={...template,running:false,decksAgeMs:0,deckError:'',
    system:{...template.system,available:true,ageMs:mode==='stale'?8000:0,cpuPercent:27.2,memoryTotalBytes:1000,memoryAvailableBytes:650,batteryPercent:84,batteryCharging:true,batteryStatus:'charging'},decks:template.decks.map((d,i)=>({ ...d, at:Date.now(), observedAgeMs:0, stale:false, playing:false, positionMs:i?0:30000 }))}
  if(mixAudio) s.audio={...liveMix,...mixAudio}
  if(mode!=='none') s.deckMediaV1={decks:media.map(m=>{
    if(mode==='changed')return {...m,generation:'media_b',title:'Fixture Track B',artist:'Other Artist',key:'8B'}
    if(mode==='stale')return {...m,ageMs:1800}
    if(mode==='noart')return {...m,generation:'media_noart',title:'Fixture without cover',artwork:false,waveform:false}
    if(mode==='neutral')return {...m,generation:'media_neutral',title:'Fixture without key',key:'C minor',artwork:false,waveform:false}
    if(mode==='slow')return {...m,generation:'media_slow',title:'Fixture slow cover',artwork:true,waveform:false}
    if(mode==='colored'||mode==='retint'||mode==='invalidColor')return {
      ...m,title:longTitle,artist:longArtist,deckColor:mode==='invalidColor'?'var(--color-accent)':mode==='retint'?'#E66625':'#DA4C6E',
    }
    return m
  })}
  if(mode==='colored'||mode==='retint'||mode==='invalidColor') s.deckMediaV1.decks.push({
    deck:2,sourceId:'local:2',generation:'media_2',title:'Second deck',artist:'Guest',key:'2B',deckColor:'#3697DD',
    ageMs:0,artwork:false,waveform:false,
  })
  return s
}
const reply=(res,type,body,code=200)=>{res.writeHead(code,{'Content-Type':type,'Content-Length':Buffer.byteLength(body),'Cache-Control':'no-store'});res.end(body)}
const json=(res,value)=>reply(res,'application/json',JSON.stringify(value))
const server=createServer(async(req,res)=>{
  try {
    if(!['GET','HEAD'].includes(req.method)) { nonReads++;return reply(res,'text/plain','GET only',405) }
    const route=new URL(req.url,'http://127.0.0.1').pathname
    if (route === '/api/status') {
      await initialGate
      if (!mixOnline) return reply(res, 'text/plain', 'test fixture offline', 503)
      const timer = mixQueue.shift()
      if (timer) {
        if (timer.delay) await sleep(timer.delay)
        mixAudio = timer.audio
      }
      return json(res, status())
    }
    if(route==='/api/info')return json(res,{version:'test-fixture',sshHost:'local-fixture'})
    if(route==='/api/profiles')return json(res,[])
    if(/^\/api\/engine-media\/cover-v1\/(?:[1-9][AB]|1[0-2][AB]|neutral)\.jpg$/.test(route))return reply(res,'image/jpeg',generatedFixture)
    if(route.startsWith('/api/engine-media/')) {
      requested.push(route)
      // Leave fixture A's assets in flight at the next boundary to exercise cancellation.
      if(mode==='holding' && route.includes('/media_a/')){heldOldRequests++;await sleep(550)}
      if(route==='/api/engine-media/1/media_a/artwork')return reply(res,'image/png',cover)
      if(route==='/api/engine-media/1/media_slow/artwork'){await sleep(3550);return reply(res,'image/png',cover)}
      if(route==='/api/engine-media/1/media_a/waveform')return json(res,assetA)
      if(route==='/api/engine-media/1/media_b/artwork')return reply(res,'image/svg+xml','<svg xmlns="http://www.w3.org/2000/svg"/>')
      if(route==='/api/engine-media/1/media_b/waveform')return json(res,assetA)
      return reply(res,'text/plain','missing',404)
    }
    const file=route==='/'?'index.html': /^\/assets\/[A-Za-z0-9_.-]+$/.test(route)?route.slice(1):''
    if(!file)return reply(res,'text/plain','missing',404)
    const real=await fs.realpath(path.join(dist,file))
    if(!real.startsWith(dist+path.sep))return reply(res,'text/plain','outside dist',404)
    const types={'.html':'text/html','.css':'text/css','.js':'text/javascript','.woff2':'font/woff2','.woff':'font/woff'}
    return reply(res,types[path.extname(real)]||'application/octet-stream',await fs.readFile(real))
  } catch { if(!res.headersSent)reply(res,'text/plain','fixture file unavailable',404) }
})
await new Promise((r,j)=>{server.once('error',j);server.listen(0,'127.0.0.1',r)})
const url='http://127.0.0.1:'+server.address().port
const tmp=await fs.realpath(os.tmpdir()),profile=await fs.mkdtemp(path.join(tmp,'ozl-media-ui-'))
const exe=path.join(process.env['ProgramFiles(x86)']||'C:/Program Files (x86)','Microsoft/Edge/Application/msedge.exe')
const child=spawn(exe,['--headless','--disable-gpu','--disable-background-networking','--disable-component-update','--disable-sync','--disable-extensions','--no-first-run','--no-default-browser-check','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost','--remote-debugging-address=127.0.0.1','--remote-debugging-port=0','--window-size=1280,800','--user-data-dir='+profile,'about:blank'],{windowsHide:true,stdio:'ignore'})
child.on('error',e=>console.error('Edge launch failed:',e.message))
const exited=new Promise(resolve=>child.once('exit',resolve))
let socket, next=0
const errors=[], pending=new Map(), fileChoosers=[]
function send(method,params={}) {
  return new Promise((resolve,reject)=>{
    const id=++next,t=setTimeout(()=>{pending.delete(id);reject(Error('CDP timeout: '+method))},4500)
    pending.set(id,{resolve:v=>{clearTimeout(t);resolve(v)},reject:e=>{clearTimeout(t);reject(e)}})
    socket.send(JSON.stringify({id,method,params}))
  })
}
async function js(expression){
  const r=await send('Runtime.evaluate',{expression,returnByValue:true})
  if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description??r.exceptionDetails.text)
  return r.result.value
}
const viewport=(width,height)=>send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false})
async function shot(name){
  if(!screenshots)return
  await sleep(250)
  const png=await send('Page.captureScreenshot',{format:'png'})
  await fs.writeFile(path.join(screenshots,name+'.png'),Buffer.from(png.data,'base64'))
}

try {
 const port=await until(async()=>{try{return (await fs.readFile(path.join(profile,'DevToolsActivePort'),'utf8')).split(/\r?\n/)[0]}catch{return ''}})
 const pages=await fetch('http://127.0.0.1:'+port+'/json/list').then(r=>r.json())
 socket=new WebSocket(pages.find(x=>x.type==='page').webSocketDebuggerUrl)
 await new Promise((r,j)=>{socket.onopen=r;socket.onerror=j})
 socket.onmessage=e=>{
   const m=JSON.parse(e.data)
   if(m.id){const work=pending.get(m.id);if(work){pending.delete(m.id);m.error?work.reject(Error(m.error.message)):work.resolve(m.result)}}
   if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.text)
   if(m.method==='Page.fileChooserOpened')fileChoosers.push(m.params)
 }
 await send('Page.enable')
 await send('Runtime.enable')
 await send('Page.setInterceptFileChooserDialog', { enabled: true })
 await send('Page.addScriptToEvaluateOnNewDocument', { source: `
   localStorage.setItem('ozldmx.pollMs', '100')
   window.deckPickerCalls = 0
   window.showOpenFilePicker = async () => { window.deckPickerCalls++; return [] }
 ` })
 await viewport(1920,1080)
 await send('Page.navigate',{url})
 await until(()=>js('!!document.querySelector(\'button[aria-label="Engine OS"]\')'))
 await js('document.querySelector(\'button[aria-label="Engine OS"]\').click()')
 await until(()=>js("document.querySelectorAll('.eos__title-skeleton').length===2 && document.querySelectorAll('.eos__cover-skeleton').length===2"))
 assert(await js("(()=>{const title=document.querySelector('.eos__deck-title');document.documentElement.dataset.uiMotion='reduced';return title.getAttribute('aria-busy')==='true' && getComputedStyle(title.querySelector('.eos__skeleton')).animationName==='none'})()"))
 releaseInitial()
 await until(()=>js('!!document.querySelector(\'.eos__deck[data-live="true"]\')'))
 const snapshot=()=>js(`(()=>{
   const select=s=>document.querySelector(s),d=select('.eos__deck[data-deck="1"]')
   return {title:d.querySelector('.eos__track-text').textContent, art:d.querySelector('img.eos__deck-cover:not([data-generated-cover])')?.naturalWidth||0, key:d.querySelector('.eos__meta-key').textContent,
     otherArt:!!select('.eos__deck[data-deck="2"] .eos__deck-cover'), generated:d.querySelector('[data-generated-cover]')?.getAttribute('data-generated-cover'),
     generatedSrc:d.querySelector('[data-generated-cover]')?.getAttribute('src')??'',
     skeleton:!!d.querySelector('.eos__cover-skeleton'),busy:d.querySelector('.eos__deck-title')?.getAttribute('aria-busy'),width:d.querySelector('.eos__cover-slot').getBoundingClientRect().width,native:!!select('[data-native-wave]'), bands:document.querySelectorAll('.eos__wave-band').length,
     rail:select('.eos__status').getBoundingClientRect().width,btns:document.querySelectorAll('.eos__status-btn').length,
     system:[...document.querySelectorAll('.eos__status-reading')].map(e=>({ id:e.dataset.stat,text:e.querySelector('span').textContent,icon:e.querySelector('i').className,iconX:e.querySelector('i').getBoundingClientRect().x,valueX:e.querySelector('span').getBoundingClientRect().x,y:e.getBoundingClientRect().y })),
     clockY:select('.eos__status-clock').getBoundingClientRect().y}
 })()`)
 const layout=()=>js(`(() => {
   const shell=document.querySelector('.eos'), waves=shell.querySelector('.eos__waves')
   return {
     waveTop:waves.getBoundingClientRect().top-shell.getBoundingClientRect().top,
     heights:[...shell.querySelectorAll('.eos__deck')].map(d=>d.getBoundingClientRect().height),
   }
 })()`)
 const lanes=()=>js(`[...document.querySelectorAll('.eos__lane')].map(lane=>({
   note:lane.querySelector('.eos__lane-hint')?.textContent ?? '',
   wave:!!lane.querySelector('.eos__wave-shape'),
   grid:lane.querySelectorAll('.eos__grid line').length,
   playhead:!!lane.querySelector('.eos__playhead'),
 }))`)
 async function clickTitle(id){
   const q=JSON.stringify('#eos-track-'+id)
   const title=await js(`(() => {
     const el=document.querySelector(`+q+`), r=el.getBoundingClientRect()
     return {
       x:Math.round(r.x+r.width/2), y:Math.round(r.y+r.height/2), cursor:getComputedStyle(el).cursor,
       action:!!el.closest('label,button,a[href],input,[role=button],[role=link],[tabindex]'),
       tabIndex:el.tabIndex,
     }
   })()`)
   assert(title.x>0 && title.y>0 && title.cursor!=='pointer' && !title.action)
   assert.equal(title.tabIndex,-1,'title is not a tab stop')
   await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:title.x,y:title.y})
   await send('Input.dispatchMouseEvent',{type:'mousePressed',x:title.x,y:title.y,button:'left',clickCount:1})
   await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:title.x,y:title.y,button:'left',clickCount:1})
   assert.equal(await js("!!document.activeElement.closest('.eos__deck-title')"),false)
   assert.equal(await js('window.deckPickerCalls'),0)
   assert.deepEqual(fileChoosers,[])
 }
 async function noPairing(){
   assert(await js(`(() => {
     const engine=document.querySelector('.eos')
     const text=[engine.innerText,...[...engine.querySelectorAll('[title],[aria-label]')]
       .flatMap(el=>[el.title,el.getAttribute('aria-label')])].join(' ')
     return !engine.querySelector('input[type=file],.eos__local-file,.eos__clear-file,.eos__file-label') &&
       !/(живая сетка бита|нажмите на название|выбрать аудиофайл|выберите тот же трек|файл пк|live beat grid|click the title|pair audio file|choose the same track|pc file)/i.test(text)
   })()`))
 }
 const initial=await snapshot()
 const initialWide=await layout()
 await noPairing()
 const emptyLanes=await lanes()
 assert(emptyLanes.every(l=>l.grid===21 && !l.wave))
 assert.equal(emptyLanes[0].note,'','a live grid without analysis has no overlay')
 await clickTitle(1)
 await clickTitle(2)
 await shot('numark-only-empty-1920')
 assert(!initial.art&&!initial.native&&!initial.generated&&!initial.skeleton);assert.equal(initial.width,36);assert.equal(requested.length,0);assert.equal(initial.rail,56);assert.equal(initial.btns,1)
 assert.deepEqual(initial.system.map(r=>[r.id,r.text]),[['battery','84%'],['cpu','27%'],['ram','35%']])
 assert.match(initial.system[0].icon,/bi-battery-charging/);assert.match(initial.system[1].icon,/bi-cpu/);assert.match(initial.system[2].icon,/bi-memory/)
 assert(initial.system.every((r,i)=>r.iconX<r.valueX && r.y<(initial.system[i+1]?.y??initial.clockY)))
 console.log('System rail: battery 84% (charging icon), CPU 27%, RAM in use 35%, each beside its icon, followed by the original time.')


 mode='holding'
 await until(()=>heldOldRequests>=2)
 assert((await snapshot()).skeleton)
 mode='changed'
 const changed=await until(async()=>{const d=await snapshot();return d.title.includes('Fixture Track B')&&d})
 assert(!changed.art&&!changed.native&&!changed.otherArt)
 await sleep(800)
 const clean=await until(async()=>{const d=await snapshot();return d.title.includes('Fixture Track B')&&d.generated==='8B'&&d})
 assert(!clean.art&&!clean.native&&!clean.skeleton,'aborted or mismatched A never populates deck B')
 assert.equal(clean.key,'8B')

 mode='noart'
 const generated=await until(async()=>{const d=await snapshot();return d.generated==='5A'&&d})
 assert.equal(generated.generatedSrc,'/api/engine-media/cover-v1/5A.jpg');assert(!generated.skeleton&&!generated.otherArt)
 mode='neutral'
 const neutral=await until(async()=>{const d=await snapshot();return d.generated==='neutral'&&d})
 assert.equal(neutral.width,36);assert(!neutral.skeleton)
 mode='slow'
 await until(async()=>{const d=await snapshot();return d.title.includes('Fixture slow cover')&&d.skeleton&&d})
 const waited=await until(async()=>{const d=await snapshot();return d.title.includes('Fixture slow cover')&&d.generated==='5A'&&d})
 assert(!waited.skeleton&&!waited.art,'artwork skeleton has a finite visual budget')
 const recovered=await until(async()=>{const d=await snapshot();return d.title.includes('Fixture slow cover')&&d.art&&d})
 assert(!recovered.generated&&!recovered.skeleton&&recovered.width===36,'real cover wins when available')

 mode='a'
 const live=await until(async()=>{const d=await snapshot();return d.title.includes('Fixture Track A')&&d.art&&d.native&&d})
 assert.equal(live.bands,3);assert(!live.otherArt&&!live.generated&&!live.skeleton);assert.equal(live.key,'5A');assert.equal(live.rail,56)
 assert(live.title.includes('Fixture Artist'))
 assert.deepEqual(await layout(),initialWide,'native analysis does not move the deck header or lane')
 assert.equal((await lanes())[0].wave,true)
 await clickTitle(1)
 assert((await snapshot()).native,'clicking a loaded title leaves the native analysis intact')
 await shot('numark-only-wave-1920')
 await viewport(1366,768)
 const colors=()=>js(`[...document.querySelectorAll('.eos__deck')].map(d=>{
   const bits=[...d.querySelectorAll('.eos__beat-tick')], active=bits.find(x=>x.classList.contains('eos__beat-tick--on'))
   return {field:d.dataset.deckColor??null, fill:active&&getComputedStyle(active).backgroundColor,
     indexes:bits.map((b,i)=>b===active?i+1:0).filter(Boolean), ticks:bits.map(b=>[b.offsetWidth,b.offsetHeight]),
     light:getComputedStyle(d).backgroundImage, bounds:getComputedStyle(d).backgroundSize}
 })`)
 const fallback=await colors()
 assert.deepEqual(fallback.map(d=>d.field),[null,null]);assert.deepEqual(fallback.map(d=>d.fill),['rgb(185, 193, 208)','rgb(185, 193, 208)'])
 assert(await js("!document.querySelector('.eos__deck--1 .eos__track-name').classList.contains('eos-track-line--overflow')"))
 assert(await js("document.querySelector('.eos__lane--1 .eos__playhead').getAttribute('x1')==='500'"))
 assert(await js("document.querySelector('.eos__status-btn').getAttribute('aria-pressed')==='true'"))
 await js("document.querySelector('.eos__status-btn').click()")
 await until(()=>js("!document.querySelector('#eos-mix')"))
 await js("document.querySelector('.eos__status-btn').click()")
 await until(()=>js("!!document.querySelector('#eos-mix')"))

 mode='colored'
 const [deck1,deck2]=await until(async()=>{const rows=await colors();return rows[0].field==='#da4c6e'&&rows})
 assert.deepEqual([deck1.field,deck2.field],['#da4c6e','#3697dd'])
 assert.deepEqual([deck1.fill,deck2.fill],['rgb(218, 76, 110)','rgb(54, 151, 221)'])
 assert.deepEqual([deck1.indexes,deck2.indexes],[[4],[1]])
 assert([deck1,deck2].every(d=>d.ticks.length===4&&d.ticks.every(([w,h])=>w===14&&h===4)))
 assert(deck1.light.includes('rgb(218, 76, 110)')&&deck2.light.includes('rgb(54, 151, 221)'))
 assert(deck1.bounds.includes('100% 3px, 100% 16px'))
 await js("document.documentElement.dataset.theme='light'")
 assert.deepEqual((await colors()).map(d=>d.fill),['rgb(218, 76, 110)','rgb(54, 151, 221)'])
 await js("document.documentElement.dataset.uiMotion='full'")
 await until(()=>js("document.querySelector('.eos__track-name').classList.contains('eos-track-line--overflow')"))
 const label=await js(`(()=>{
  const title=document.querySelector('#eos-track-1'), artist=document.querySelector('#eos-artist-1')
  const motion=title.querySelector('.eos-track-line__motion'), anim=motion.getAnimations()[0]
  const keyframes=anim?.effect.getKeyframes() ?? []
  return {
    title:title.textContent, tooltip:title.title, artistTop:artist.getBoundingClientRect().top,
    titleTop:title.getBoundingClientRect().top, artistTooltip:artist.title,
    animation:getComputedStyle(motion).animationName, mask:getComputedStyle(title).maskImage,
    start:keyframes[0]?.transform,end:keyframes.at(-1)?.transform,
  }
 })()`)
 assert.equal(label.title,longTitle);assert.equal(label.tooltip,longTitle);assert(label.artistTop>label.titleTop)
 assert.equal(label.artistTooltip,longArtist);assert.equal(label.animation,'eos-track-pan')
 assert.notEqual(label.mask,'none');assert.equal(label.start,label.end)
 await shot('deck-colors')
 await viewport(520,768)
 const compactLayout=await layout()
 await clickTitle(1)
 await clickTitle(2)
 assert.equal(await js("getComputedStyle(document.querySelector('#eos-track-1 .eos-track-line__motion')).animationPlayState"),'running','leaving the title resumes its marquee')
 await clickTitle(1)
 assert.equal(await js("getComputedStyle(document.querySelector('#eos-track-1 .eos-track-line__motion')).animationPlayState"),'paused','hover pauses long display text without making it interactive')
 await noPairing()
 assert((await snapshot()).native)
 await shot('numark-only-wave-520')
 await viewport(375,667)
 const compact=await snapshot()
 assert.equal(compact.width,30);assert.equal(compact.rail,56)
 assert(await js(`(()=>{
   const canvas=document.querySelector('.eos'), waves=document.querySelector('.eos__waves'), rail=document.querySelector('.eos__status')
   return canvas.scrollWidth<=canvas.clientWidth+1 && waves.getBoundingClientRect().height>150 &&
     rail.getBoundingClientRect().right<=innerWidth && [...document.querySelectorAll('.eos__deck')].every(d=>d.scrollWidth<=d.clientWidth+1)
 })()`),'deck header must not push out waves or rail at 375px')
 await shot('deck-colors-narrow')
 await js("document.documentElement.dataset.uiMotion='reduced'")
 assert.equal(await js("getComputedStyle(document.querySelector('#eos-track-1 .eos-track-line__motion')).animationName"),'none')
 assert.notEqual(await js("getComputedStyle(document.querySelector('#eos-track-1')).maskImage"),'none')
 mode='retint'
 await until(async()=>(await colors())[0].fill==='rgb(230, 102, 37)')
 assert.equal((await colors())[1].fill,'rgb(54, 151, 221)')
 mode='invalidColor'
 await until(async()=>(await colors())[0].fill==='rgb(185, 193, 208)')
 assert.equal((await colors())[1].fill,'rgb(54, 151, 221)')
 await viewport(1366,768)
 mode='stale'
 const stale=await until(async()=>{const d=await snapshot();return !d.title.includes('Fixture Track')&&!d.art&&!d.native&&d})
 assert.equal(stale.key,'--');assert.equal(stale.rail,56);assert(!stale.generated&&!stale.skeleton);assert(stale.system.every(r=>r.text==='—'))
 assert.deepEqual((await colors()).map(d=>d.field),[null,null])

 mode='none'
 await viewport(520,768)
 await until(async()=>!(await snapshot()).native)
 assert.deepEqual(await layout(),compactLayout,'clearing analysis does not move the compact deck header or lane')
 await noPairing()
 assert((await lanes()).every(l=>l.grid===21 && !l.wave))
 assert.equal((await lanes())[0].note,'')
 await clickTitle(1)
 await shot('numark-only-empty-520')

 const meters=()=>js(`(() => {
   const node=document.querySelector('#eos-mix')
   const canvas=document.createElement('canvas')
   canvas.width=canvas.height=1
   const ctx=canvas.getContext('2d',{willReadFrequently:true})
   function rgba(css){
     ctx.clearRect(0,0,1,1)
     ctx.fillStyle=css
     ctx.fillRect(0,0,1,1)
     return [...ctx.getImageData(0,0,1,1).data]
   }
   const rect=e=>{const {x,y,width,height}=e.getBoundingClientRect();return {x,y,width,height}}
   return {
     box:rect(node),
     bg:rgba(getComputedStyle(node).backgroundColor),
     rows:[...node.querySelectorAll('[role=meter]')].map(meter=>{
       const strip=meter.querySelector('.eos__mix-segments'), fill=meter.querySelector('.eos__mix-fill')
       const dim=getComputedStyle(strip), bright=getComputedStyle(fill)
       return {
         label:meter.getAttribute('aria-label'), current:Number(meter.getAttribute('aria-valuenow')),
         text:meter.getAttribute('aria-valuetext'), value:meter.parentElement.querySelector('.eos__mix-value').textContent,
         track:rect(meter), strip:rect(strip), fill:rect(fill),
         mask:dim.maskImage, on:rgba(bright.backgroundColor), off:rgba(dim.backgroundColor),
         animation:bright.transitionDuration, hidden:strip.getAttribute('aria-hidden')
       }
     }),
   }
 })()`)
 const luma=([r,g,b])=>[r,g,b].map(c=>c/255).map(c=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4)
   .reduce((total,n,i)=>total+n*[.2126,.7152,.0722][i],0)
 const contrast=(a,b)=>(Math.max(luma(a),luma(b))+.05)/(Math.min(luma(a),luma(b))+.05)
 function assertSegmentation(rows, ratios){
   for(const [i,row] of rows.entries()){
     assert.match(row.mask,/repeating-linear-gradient/)
     assert.match(row.mask,/4px/)
     assert.match(row.mask,/7px/)
     assert.equal(row.strip.height,8)
     assert.equal(row.hidden,'true')
     assert.equal(row.animation,'0s','the app reduced-motion setting skips the visual tween')
     assert(row.track.width-row.strip.width>=0 && row.track.width-row.strip.width<7)
     assert.equal(row.strip.width % 7,0,'never paint a truncated trailing cell')
     assert.equal(row.fill.width,Math.round(row.strip.width/7*ratios[i])*7,'light the nearest whole LED to the true reading')
     assert(row.fill.width>=0 && row.fill.width<=row.strip.width)
   }
 }
 mixAudio={}
 const expected=[.8291666667,.55,.64,.53,.56]
 const shown=await until(async()=>{const m=await meters();return m.rows.length===5&&m})
 assert.deepEqual(shown.rows.map(r=>r.label),['Общий','Низкие','Средние','Высокие','Удар'])
 assert.deepEqual(shown.rows.map(r=>r.current),[83,55,64,53,56])
 assert.deepEqual(shown.rows.map(r=>r.value),['-12.3 dB','55%','64%','53%','56%'])
 assert(shown.rows.every(r=>r.text===r.value))
 for(const width of [1920,1419,1366,520,375,320]){
   await viewport(width,768)
   const result=await meters()
   assert(result.rows.every(r=>r.track.x>=result.box.x && r.track.x+r.track.width<=result.box.x+result.box.width))
   assert(result.rows.every(r=>r.track.width===result.rows[0].track.width))
   assertSegmentation(result.rows,expected)
 }
 await viewport(1366,768)
 const themes=['default','light','emerald','night-blue','par8dj','ny27','engine-dj','mono','copper','phosphor','paper']
 let worst=Infinity
 for(const theme of themes){
   await js('document.documentElement.dataset.theme='+JSON.stringify(theme))
   const {bg,rows}=await meters()
   const first=rows[0], beat=rows[4]
   assert.deepEqual(rows.slice(0,4).map(row=>row.on),Array(4).fill(first.on))
   assert(first.on[3]===255 && first.off[3]===255 && beat.off[3]===255)
   assert(beat.on[0]>beat.on[1] && beat.on[1]>beat.on[2],'hit remains amber')
   assert(beat.off[0]>beat.off[1] && beat.off[1]>beat.off[2],'dimmed hit track keeps amber')
   const ratio=Math.min(contrast(first.on,first.off),contrast(beat.on,beat.off))
   assert(ratio>=3,theme+' active and inactive LEDs must be distinguishable')
   assert(contrast(first.off,bg)>1.15 && contrast(beat.off,bg)>1.15,'dark gaps must remain visible')
   worst=Math.min(worst,ratio)
 }
 await js("document.documentElement.dataset.theme='ny27'")
 await shot('master-mix-led-1366')
 const meterProof={desktop:await meters()}
 await viewport(375,667)
 await shot('master-mix-led-375')
 meterProof.compact=await meters()
 meterProof.lowestActiveContrast=worst
 if(screenshots) await fs.writeFile(path.join(screenshots,'master-mix-led-proof.json'),JSON.stringify(meterProof,null,2)+'\n')

 mixAudio={dbFS:-72,bass:0,mid:0,high:0,hit:0}
 const silence=await until(async()=>{const m=await meters();return m.rows.length===5 && m.rows.every(r=>r.current===0) && m})
 assertSegmentation(silence.rows,[0,0,0,0,0])
 assert(silence.rows.every(r=>r.strip.width>0 && r.fill.width===0),'silence cannot create a single lit LED')
 mixAudio={dbFS:0,bass:1,mid:1,high:1,hit:1}
 const loud=await until(async()=>{const m=await meters();return m.rows.length===5 && m.rows.every(r=>r.current===100) && m})
 assertSegmentation(loud.rows,[1,1,1,1,1])
 assert(loud.rows.every(r=>r.strip.width===r.fill.width),'full signal uses the last complete LED')
 mixAudio={ageMs:2000}
 await until(()=>js("document.querySelector('.eos__mix-empty')?.textContent === 'Аудиовход недоступен'"))
 assert.equal((await meters()).rows.length,0,'stale input must not retain a lit or dim meter')
 mixAudio={}
 await until(async()=> (await meters()).rows.length===5)
 assertSegmentation((await meters()).rows,expected)
 console.log('PASS Master Mix: real readings/announced units, whole-cell LED fill and gaps at 320–1920, silence/full/stale, amber hit, no motion delay, 11 theme contrasts (min '+worst.toFixed(2)+':1).')

 await checkMasterMixMotion({ js, send, until, sleep, viewport, screenshots, shot,
   setMix: audio => { mixAudio = audio },
   queueMix: queue => { mixQueue = queue },
   setOnline: online => { mixOnline = online },
 })
 mixAudio = {}

 await js(`localStorage.setItem('ozldmx.appearance', JSON.stringify({lang:'en'}))`)
 await send('Page.reload')
 await until(()=>js('!!document.querySelector(\'button[aria-label="Engine OS"]\')'))
 await js('document.querySelector(\'button[aria-label="Engine OS"]\').click()')
 await until(()=>js('document.querySelector("#eos-track-1")?.textContent==="Title not reported"'))
 await noPairing()
 await clickTitle(1)
 assert.equal((await lanes())[0].wave,false)
 assert.equal((await lanes())[0].note,'')
 const english=await until(async()=>{const m=await meters();return m.rows.length===5&&m})
 assert.deepEqual(english.rows.map(r=>r.label),['Overall','Low','Mid','High','Hit'])
 assert(english.rows.every(r=>r.text===r.value))
 assert.equal(nonReads,0)
 assert.deepEqual(errors,[])
 console.log('PASS Engine OS: passive titles in RU/EN, no browser or HTML file picker, clear grid without instructions or fabricated analysis, exact native wave, 1920/520/375 geometry, cover/loading/ignore stale, colors/beats, marquee/reduced motion, Mix and zero writes.')
} finally {
 releaseInitial()
 if(socket?.readyState===WebSocket.OPEN){await send('Browser.close').catch(()=>{});socket.close()}
 await Promise.race([exited,sleep(1400)])
 if(child.exitCode===null&&!child.killed)child.kill()
 await Promise.race([exited,sleep(1400)])
 server.closeAllConnections();server.close()
 const resolved=await fs.realpath(profile).catch(()=>'')
 if(resolved && path.dirname(resolved)===tmp && /^ozl-media-ui-[a-z0-9]+$/i.test(path.basename(resolved)))
   await fs.rm(resolved,{recursive:true,force:true,maxRetries:4,retryDelay:200}).catch(()=>console.warn('Edge fixture profile still locked'))
}
