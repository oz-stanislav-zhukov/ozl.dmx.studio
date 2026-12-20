// Browser-level smoke of the just-built local EXE, using a separate, temporary Edge profile.
// Usage: node tests/engine-ui-smoke.mjs http://127.0.0.1:31835
// No playback. POST actions are blocked before transmission; only GET telemetry is requested.
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
const url=new URL(process.argv[2]||'http://127.0.0.1:31835')
if(url.protocol!=='http:'||url.hostname!=='127.0.0.1'||url.pathname!=='/'||url.username||url.password)throw Error('Loopback bridge only')
const allowEmpty=process.argv.includes('--allow-empty-decks')
const live=await fetch(new URL('api/status',url)).then(r=>{assert(r.ok);return r.json()})
assert.equal(live.running,false,'QA requires stopped DMX output')
assert(allowEmpty || live.decks.some(d=>d.deck===1 && d.source==='local' && !d.stale),'Fresh local deck 1 is required')
const d=live.decks.find(d=>d.deck===1 && d.source==='local' && !d.stale && d.positionMs>0)
const seconds=!allowEmpty && d && d.positionMs/1000 < 1650 ? Math.ceil(d.positionMs/1000)+45 : 0
const tmp=await fs.realpath(os.tmpdir()),profile=await fs.mkdtemp(path.join(tmp,'ozl-engine-smoke-'))
const exe=path.join(process.env['ProgramFiles(x86)']||'C:/Program Files (x86)','Microsoft/Edge/Application/msedge.exe')
const child=spawn(exe,['--headless','--disable-gpu','--disable-background-networking','--disable-component-update','--disable-sync','--disable-extensions','--no-first-run','--no-default-browser-check','--remote-debugging-address=127.0.0.1','--remote-debugging-port=0','--window-size=1280,800','--user-data-dir='+profile,'about:blank'],{windowsHide:true,stdio:'ignore'})
const exited=new Promise(resolve=>child.once('exit',resolve))
let socket, next=0, offline=false, blocked=0
const errors=[],waiting=new Map(),sleep=ms=>new Promise(r=>setTimeout(r,ms))
async function until(fn,timeout=12000){
  const start=Date.now();let value
  while(Date.now()-start<timeout) {value=await fn();if(value)return value;await sleep(100)}
  throw Error('Timed out: '+String(fn).slice(0,160))
}
function send(method,params={}) {
  return new Promise((resolve,reject)=>{
    const id=++next,t=setTimeout(()=>{waiting.delete(id);reject(Error('CDP timeout: '+method))},5000)
    waiting.set(id,{resolve:v=>{clearTimeout(t);resolve(v)},reject:e=>{clearTimeout(t);reject(e)}})
    socket.send(JSON.stringify({id,method,params}))
  })
}
async function js(expression) {
  const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true})
  if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)
  return r.result.value
}
try{
 const port=await until(async()=>{try{return (await fs.readFile(path.join(profile,'DevToolsActivePort'),'utf8')).split(/\r?\n/)[0]}catch{return ''}})
 const list=await fetch('http://127.0.0.1:'+port+'/json/list').then(r=>r.json())
 const target=list.find(x=>x.type==='page');assert(target)
 socket=new WebSocket(target.webSocketDebuggerUrl);await new Promise((r,j)=>{socket.onopen=r;socket.onerror=j})
 socket.onmessage=e=>{
   const m=JSON.parse(e.data)
   if(m.id){const w=waiting.get(m.id);if(w){waiting.delete(m.id);m.error?w.reject(Error(m.error.message)):w.resolve(m.result)};return}
   if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.text)
   if(m.method==='Fetch.requestPaused'){
     const {request,requestId}=m.params
     const call=request.method!=='GET' && request.method!=='HEAD'
       ? (blocked++,send('Fetch.failRequest',{requestId,errorReason:'Aborted'}))
       : offline && new URL(request.url).pathname==='/api/status'
         ? send('Fetch.fulfillRequest',{requestId,responseCode:503,responseHeaders:[{name:'Content-Type',value:'application/json'}],body:Buffer.from('{"error":"offline QA"}').toString('base64')})
         : send('Fetch.continueRequest',{requestId})
     call.catch(()=>{})
   }
 }
 await send('Page.enable');await send('Runtime.enable');await send('Fetch.enable',{patterns:[{urlPattern:url.origin+'/api/*'}]})
 await send('Page.navigate',{url:url.href})
 const selector='button[aria-label="Engine OS"]'
 await until(()=>js('!!document.querySelector('+JSON.stringify(selector)+')'))
 await js('document.querySelector('+JSON.stringify(selector)+').click()')
 if(allowEmpty)await until(()=>js("!!document.querySelector('.eos__status-reading[data-stat=\"battery\"] span') && /%/.test(document.querySelector('.eos__status-reading[data-stat=\"battery\"] span').textContent)"))
 else await until(()=>js('!!document.querySelector(\'.eos__deck[data-deck="1"][data-live="true"]\')'))
 const state=()=>js(`(()=>{
   const box=e=>{if(!e)return null;const r=e.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height,right:r.right,bottom:r.bottom}}
   const select=s=>document.querySelector(s),all=s=>[...document.querySelectorAll(s)]
   return {root:box(select('.eos')),rail:box(select('.eos__status')),clock:select('.eos__status-clock')?.textContent,
     btn:all('.eos__status-btn[aria-controls]').map(e=>({pressed:e.getAttribute('aria-pressed'),controls:e.getAttribute('aria-controls'),rect:box(e)})),
     readings:all('.eos__status-reading').map(e=>({id:e.dataset.stat,value:e.querySelector('span').textContent,icon:e.querySelector('i').className,iconX:e.querySelector('i').getBoundingClientRect().x,valueX:e.querySelector('span').getBoundingClientRect().x,y:e.getBoundingClientRect().y})),
     timeY:select('.eos__status-clock').getBoundingClientRect().y,
     mix:box(select('.eos__mix')),fx:box(select('.eos__fx')),waves:box(select('.eos__waves')),
     decks:all('.eos__deck').map(e=>({id:e.dataset.deck,live:e.dataset.live,transport:e.querySelector('.eos__deck-state').textContent,bpm:e.querySelector('.eos__meta-bpm').textContent})),
     lanes:all('.eos__lane').map(box),center:all('.eos__playhead').length}
 })()`)
 const init=await state()
 assert(init.decks.length===2 && init.lanes.every(v=>v.w>=200 && v.h>=50) && (allowEmpty || init.center>=1))
 assert.equal(init.rail.w,56);assert(init.rail.x>=init.waves.right && init.rail.bottom>=init.mix.bottom)
 assert.equal(init.mix.x,init.waves.x);assert.equal(init.mix.right,init.waves.right)
 assert.equal(init.btn.length,2);assert.deepEqual(init.btn.map(b=>b.pressed),['true','false'])
 assert.deepEqual(init.btn.map(b=>b.controls),['eos-mix','eos-midi'])
 assert(init.btn.every(b=>b.rect.w===30&&b.rect.h===30));assert(init.clock)
 assert(!init.fx);console.log('LIVE RIGHT RAIL',JSON.stringify(init))
 assert.deepEqual(init.readings.map(x=>x.id),['battery','cpu','ram'])
 assert(init.readings.every((x,i)=>x.iconX<x.valueX && x.y<(init.readings[i+1]?.y??init.timeY)))
 assert.match(init.readings[0].icon,/bi-battery/);assert.match(init.readings[1].icon,/bi-cpu/);assert.match(init.readings[2].icon,/bi-memory/)
 if(Number.isFinite(live.system?.cpuPercent))assert.match(init.readings[1].value,/^\d{1,3}%$/)
 if(live.system?.memoryTotalBytes>0 && Number.isFinite(live.system.memoryAvailableBytes))assert.match(init.readings[2].value,/^\d{1,3}%$/)
 if(!Number.isFinite(live.system?.batteryPercent))assert.equal(init.readings[0].value,'—')
 else assert.match(init.readings[0].value,/^\d{1,3}%$/)
 if(live.audio?.available)await until(()=>js("document.querySelectorAll('.eos__mix [role=meter]').length===5"))
 const clickMix=()=>js("document.querySelector('.eos__status-btn').click();")
 await clickMix()
 const none=await state();assert(!none.mix&&!none.fx);assert.deepEqual(none.rail,init.rail);assert.deepEqual(none.btn.map(b=>b.pressed),['false'])
 await send('Page.bringToFront')
 await send('Emulation.setFocusEmulationEnabled',{enabled:true})
 assert(await js("(()=>{const b=document.querySelector('.eos__status-btn');b.focus();return document.activeElement===b})()"))
 await send('Input.dispatchKeyEvent',{type:'rawKeyDown',windowsVirtualKeyCode:32,nativeVirtualKeyCode:32,key:' ',code:'Space'})
 await send('Input.dispatchKeyEvent',{type:'keyUp',windowsVirtualKeyCode:32,nativeVirtualKeyCode:32,key:' ',code:'Space'})
 await until(()=>js("!!document.querySelector('.eos__mix')"))
 await clickMix();assert(!(await state()).mix)
 await clickMix();assert((await state()).mix)
 console.log('FX absent; master mix hides, opens and responds to keyboard.')
 if(seconds) {
 const n=await js(`(()=>{
   const rate=8000,seconds=${seconds},samples=rate*seconds,buf=new ArrayBuffer(44+samples*2),v=new DataView(buf)
   const str=(at,s)=>{for(let k=0;k<s.length;k++)v.setUint8(at+k,s.charCodeAt(k))}
   str(0,'RIFF');v.setUint32(4,36+2*samples,true);str(8,'WAVE');str(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);str(36,'data');v.setUint32(40,2*samples,true)
   for(let i=0;i<samples;i++)v.setInt16(44+2*i,((i%2000)<1000?12000:7000)*Math.sin(i*2*Math.PI*220/rate),true)
   const transfer=new DataTransfer();transfer.items.add(new File([buf],'QA-paired.wav',{type:'audio/wav'}))
   const input=document.querySelector('.eos__deck[data-deck="1"] input[type=file]');input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));return samples
 })()`)
 assert(n>0)
 await until(()=>js("!!document.querySelector('.eos__lane[data-deck=\"1\"] .eos__wave-shape')"),20000)
 const paired=await js(`({title:document.querySelector('.eos__deck[data-deck="1"] .eos__deck-title').textContent,manual:document.querySelector('.eos__lane[data-deck="1"] .eos__lane-hint').textContent,wave:document.querySelector('.eos__lane[data-deck="1"] .eos__wave-shape').getAttribute('d').length,other:!!document.querySelector('.eos__lane[data-deck="2"] .eos__wave-shape')})`)
 assert(paired.title.includes('QA-paired.wav')&&paired.manual&&paired.wave>1500&&!paired.other)
 offline=true
 await until(()=>js("document.querySelectorAll('.eos__deck[data-live=true]').length===0 && !document.querySelector('.eos__playhead') && !document.querySelector('.eos__lane .eos__wave-shape') && !document.querySelector('.eos__mix [role=meter]')"))
 offline=false
 await until(()=>js("!!document.querySelector('.eos__lane[data-deck=\"1\"] .eos__wave-shape')"))
 await js("document.querySelector('.eos__deck[data-deck=\"1\"] .eos__clear-file').click()")
 await until(()=>js("!document.querySelector('.eos__lane .eos__wave-shape')"))
 console.log('Manual WAV and simulated link loss/recovery checked.')
 } else {
   offline=true;await until(()=>js("document.querySelectorAll('.eos__deck[data-live=true]').length===0 && document.querySelector('.eos__status-reading[data-stat=\"battery\"] span').textContent==='—'"))
   offline=false;await until(()=>js("!!document.querySelector('.eos__status-reading[data-stat=\"battery\"] span') && /%/.test(document.querySelector('.eos__status-reading[data-stat=\"battery\"] span').textContent)"))
   console.log('Link loss/recovery checked; live WAV pairing requires a positive deck position.')
 }
 assert.equal(blocked,0);assert.deepEqual(errors,[])
 console.log('Browser checks passed: original 56px rail/layout, master mix toggle and no FX, real mix and telemetry; zero writes.')
} finally {
 if(socket?.readyState===WebSocket.OPEN){await send('Browser.close').catch(()=>{});socket.close()}
 await Promise.race([exited,sleep(1500)])
 if(child.exitCode===null && !child.killed)child.kill()
 await Promise.race([exited,sleep(1500)])
 const resolved=await fs.realpath(profile).catch(()=>'')
 if(resolved && path.dirname(resolved)===tmp && /^ozl-engine-smoke-[a-z0-9]+$/i.test(path.basename(resolved))){
   await fs.rm(resolved,{recursive:true,force:true,maxRetries:5,retryDelay:250}).catch(()=>console.warn('Edge test profile still locked'))
 }
}
