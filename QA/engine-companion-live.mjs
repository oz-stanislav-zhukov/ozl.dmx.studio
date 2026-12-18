// Live proof of the optional EngineX read-only producer; no playback/DMX actions.
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
const scope=process.argv.includes('--fixture')?'FIXTURE':'LIVE'
const coverPlaceholder=process.argv.includes('--expect-generated')
const titleOnly=process.argv.includes('--title-only')||coverPlaceholder
const url=new URL(process.argv[2]??'http://127.0.0.1:31835')
assert(url.protocol==='http:'&&url.hostname==='127.0.0.1'&&url.pathname==='/'&&!url.username&&!url.password)
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
async function until(fn,ms=12000){for(const end=Date.now()+ms;Date.now()<end;){const v=await fn();if(v)return v;await sleep(100)}throw Error('Timeout: '+String(fn).slice(0,120))}
async function get(p){return fetch(new URL(p,url),{redirect:'error',signal:AbortSignal.timeout(4000)})}
const info=await get('api/info').then(r=>r.json())
const track=await until(async()=>{
 const response=await get('api/status');if(!response.ok)return null
 const s=await response.json()
 const found=s.deckMediaV1?.decks?.find(d=>d.title && (coverPlaceholder ? d.artwork!==true : titleOnly || d.artwork===true)&&d.ageMs<1500&&/^[a-zA-Z0-9_-]{1,64}$/.test(d.generation))
 if(!found)return null
 if(titleOnly)return {...found,details:{outputRunning:s.running,artworkAdvertised:found.artwork===true}}
 const asset=await get('api/engine-media/'+found.deck+'/'+found.generation+'/artwork')
 if(!asset.ok||!['image/png','image/jpeg'].includes(asset.headers.get('content-type')))return null
 const bytes=Buffer.from(await asset.arrayBuffer());assert(bytes.length>24&&bytes.length<=1<<20)
 return {...found,details:{mime:asset.headers.get('content-type'),bytes:bytes.length,digest:createHash('sha256').update(bytes).digest('hex').slice(0,12),outputRunning:s.running}}
},15000)
console.log(scope+' COMPANION->BRIDGE->DESKTOP',JSON.stringify({version:info.version,deck:track.deck,title:track.title,artist:track.artist,ageMs:track.ageMs,...track.details}))
const tmp=await fs.realpath(os.tmpdir()),profile=await fs.mkdtemp(path.join(tmp,'ozl-companion-live-'))
const exe=path.join(process.env['ProgramFiles(x86)']||'C:/Program Files (x86)','Microsoft/Edge/Application/msedge.exe')
const child=spawn(exe,['--headless','--disable-gpu','--disable-background-networking','--disable-component-update','--disable-sync','--disable-extensions','--no-first-run','--no-default-browser-check','--remote-debugging-address=127.0.0.1','--remote-debugging-port=0','--window-size=1280,800','--user-data-dir='+profile,'about:blank'],{windowsHide:true,stdio:'ignore'})
child.on('error',e=>console.error('Edge launch failed:',e.message))
const exited=new Promise(r=>child.once('exit',r)),waiting=new Map()
let socket,id=0,nonReads=0
const errors=[]
function send(method,params={}){return new Promise((r,j)=>{
 const n=++id,t=setTimeout(()=>{waiting.delete(n);j(Error('CDP timeout: '+method))},4500)
 waiting.set(n,{r:v=>{clearTimeout(t);r(v)},j:e=>{clearTimeout(t);j(e)}})
 socket.send(JSON.stringify({id:n,method,params}))
})}
async function js(expression){const r=await send('Runtime.evaluate',{expression,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value}
try{
 const port=await until(async()=>{try{return (await fs.readFile(path.join(profile,'DevToolsActivePort'),'utf8')).split(/\r?\n/)[0]}catch{return''}})
 const page=(await fetch('http://127.0.0.1:'+port+'/json/list').then(r=>r.json())).find(d=>d.type==='page')
 socket=new WebSocket(page.webSocketDebuggerUrl);await new Promise((r,j)=>{socket.onopen=r;socket.onerror=j})
 socket.onmessage=e=>{
   const m=JSON.parse(e.data)
   if(m.id){const w=waiting.get(m.id);if(w){waiting.delete(m.id);m.error?w.j(Error(m.error.message)):w.r(m.result)}}
   if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.text)
   if(m.method==='Fetch.requestPaused'){
     const {request,requestId}=m.params
     if(request.method!=='GET'&&request.method!=='HEAD'){nonReads++;void send('Fetch.failRequest',{requestId,errorReason:'Aborted'}).catch(()=>{})}
     else void send('Fetch.continueRequest',{requestId}).catch(()=>{})
   }
 }
 await send('Page.enable');await send('Runtime.enable');await send('Fetch.enable',{patterns:[{urlPattern:url.origin+'/api/*'}]});await send('Page.navigate',{url:url.href})
 const select='button[aria-label="Engine OS"]'
 await until(()=>js('!!document.querySelector('+JSON.stringify(select)+')'))
 await js('document.querySelector('+JSON.stringify(select)+').click()')
 const chosen='.eos__deck[data-deck="'+track.deck+'"]'
 const snap=await until(async()=>{
   const state=await js(`(()=>{const d=document.querySelector(${JSON.stringify(chosen)});if(!d)return null;
       const i=d.querySelector('.eos__deck-cover');
       return {title:d.querySelector('.eos__file-text')?.textContent,key:d.querySelector('.eos__meta-key')?.textContent,width:i?.naturalWidth??0,height:i?.naturalHeight??0,
         generated:d.querySelector('[data-generated-cover]')?.getAttribute('data-generated-cover')??null,source:i?.getAttribute('src')??'',rail:document.querySelector('.eos__status')?.getBoundingClientRect().width,
         mix:!!document.querySelector('.eos__mix'),meters:document.querySelectorAll('.eos__status-reading').length}
   })()`)
   return state?.title.includes(track.title)&&(coverPlaceholder ? !!state.generated : titleOnly || state.width>0&&state.height>0)&&state
 })
 if(!titleOnly){assert(snap.source.startsWith('blob:'));assert(snap.width<=2048&&snap.height<=2048)}
 if(track.key)assert.equal(snap.key,track.key)
 if(coverPlaceholder)assert.equal(snap.generated,/^(?:1[0-2]|[1-9])[AB]$/.test(track.key??'') ? track.key : 'neutral')
 assert.equal(snap.rail,56);assert.equal(snap.mix,true);assert.equal(snap.meters,3)
 assert.deepEqual(errors,[]);assert.equal(nonReads,0)
 console.log(scope+' ENGINE OS DOM',JSON.stringify({deck:track.deck,title:snap.title,key:snap.key,cover:snap.width?[snap.width,snap.height]:null,generated:snap.generated,originalRail:snap.rail,mix:snap.mix,systemRows:snap.meters,nonReads}))
} finally {
 if(socket?.readyState===WebSocket.OPEN){await send('Browser.close').catch(()=>{});socket.close()}
 await Promise.race([exited,sleep(1000)])
 if(child.exitCode===null&&!child.killed)child.kill()
 await Promise.race([exited,sleep(1500)])
 const p=await fs.realpath(profile).catch(()=>'')
 if(p&&path.dirname(p)===tmp&&/^ozl-companion-live-[a-z0-9]+$/i.test(path.basename(p)))await fs.rm(p,{recursive:true,force:true,maxRetries:4,retryDelay:200}).catch(()=>console.warn('Edge QA profile still locked'))
}
