'use strict'
// Test-only wrapper around the packaged, byte-identical main/preload/renderer/Go executable.
// Hidden window with synthetic profile, no real-site access or hardware connection.
const {app,BrowserWindow,dialog}=require('electron')
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {createHash}=require('node:crypto')
const {setTimeout:sleep}=require('node:timers/promises')
const resources=fs.realpathSync(process.env.OZL_HISTORY_TEST_RESOURCES)
const profile=fs.realpathSync(process.env.OZL_HISTORY_TEST_PROFILE)
const phase=process.env.OZL_HISTORY_TEST_PHASE||'one'
assert.equal(path.basename(resources),'resources')
assert.match(profile,/ozl-meter-motion-[0-9a-f]+[\\/]QA[\\/]history-profile-[a-zA-Z0-9_-]+$/i)
assert.equal(JSON.parse(fs.readFileSync(path.join(profile,'connection.json'),'utf8')).host,'127.0.0.1')
const qa=path.dirname(profile)
app.commandLine.appendSwitch('studio-profile',profile)
app.commandLine.appendSwitch('disable-background-networking')
app.commandLine.appendSwitch('disable-component-update')
app.commandLine.appendSwitch('disable-sync')
app.commandLine.appendSwitch('no-proxy-server')
app.commandLine.appendSwitch('host-resolver-rules','MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost')
app.disableHardwareAcceleration()
app.setPath('userData',profile);app.setPath('sessionData',profile)
Object.defineProperty(process,'resourcesPath',{value:resources,configurable:true})
delete process.env.NY27_NOW_PLAYING_ENABLED
delete process.env.PORTABLE_EXECUTABLE_DIR
process.env.NY27_NOW_PLAYING_TOKEN=createHash('sha384').update('offline QA only ' + profile).digest('base64url')
const secret=process.env.NY27_NOW_PLAYING_TOKEN
if(phase==='three') delete process.env.NY27_NOW_PLAYING_TOKEN
const result={phase,run:path.basename(profile),safeProfile:true,checks:[]}
let finished=false,mark='boot'
function finish(error) {
 if(finished)return
 finished=true
 if(error)result.error=mark+': '+String(error.stack||error)
 result.ok=!error
 fs.writeFileSync(path.join(qa,'history-smoke-'+phase+'.json'),JSON.stringify(result,null,2))
 if(error)process.exitCode=1
 app.quit()
}
dialog.showErrorBox=(title,message)=>finish(Error(title+': '+message))
const timer=setTimeout(()=>finish(Error('timed out')),45000);timer.unref()
const q=s=>'document.querySelector('+JSON.stringify(s)+')'
app.on('browser-window-created',(_,w)=>{
 // Keep QA off the operator's desktop. Rendering remains active for functional checks.
 w.show=()=>{};w.focus=()=>{};w.webContents.setBackgroundThrottling(false)
 if(w.getParentWindow())return
 const run=code=>w.webContents.executeJavaScript(code,true)
 async function wait(label,fn) {
  mark=label
  for(let i=0;i<100;i++){let v;try{v=await fn()}catch{}if(v)return v;await sleep(100)}
  throw Error('Timed out: '+label)
 }
 w.webContents.once('did-finish-load',async()=>{
  try{
   const origin=new URL(w.webContents.getURL())
   assert.equal(origin.hostname,'127.0.0.1')
   const info=await run('fetch("/api/info").then(r=>r.json())')
   assert.equal(info.version,'0.6.19');assert.equal(info.connectionState.config.host,'127.0.0.1')
   assert.equal(path.resolve(info.connectionState.configPath),path.join(profile,'connection.json'))
   const dist=path.join(path.dirname(qa),'web','dist')
   for(const name of ['index.html', ...fs.readdirSync(path.join(dist,'assets')).map(n=>'assets/'+n)]){
    assert.match(name,/^(?:index\.html|assets\/[A-Za-z0-9_.-]+)$/)
    const url=new URL(name==='index.html'?'/':'/'+name,origin)
    const res=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(2500)})
    assert.equal(res.status,200)
    assert.deepEqual(Buffer.from(await res.arrayBuffer()),fs.readFileSync(path.join(dist,name)))
   }
   result.checks.push('all embedded Vue HTML/CSS/JS/font bytes match the isolated production build')
   result.checks.push('actual packaged configuration, renderer and 0.6.19 helper matched')
   const rail='.rail__btn[aria-label="Заказы NY27"],.rail__btn[aria-label="NY27 requests"]'
   await wait('orders rail',()=>run('!!'+q(rail)))
   await run(q(rail)+'.click()')
   const h=q('button[role="switch"][aria-labelledby="ny27-history-label"]'), n=q('button[role="switch"][aria-labelledby="ny27-now-playing-label"]')
   await wait('public history and now-playing switches',()=>run('!!'+h+' && !!'+n+' && !'+h+'.disabled && !'+n+'.disabled'))
   await wait('actual footer version',()=>run('document.querySelector(".statusbar")?.textContent.includes("0.6.19")'))
   result.checks.push('actual 0.6.19 footer visible in the shipped renderer')
   const text=await run(q('#ny27-history-description')+'.textContent')
   assert.match(text,/public|видны всем/i);assert.match(text,/not sent|не отправляются/i)
   assert.equal(await run('Object.keys(window.ozlNy27History).sort().join(",")'),'get,set')
   assert.equal(await run('typeof window.require'), 'undefined')
   assert.equal((await run('window.ozlNy27History.get().then(JSON.stringify)')).includes(secret),false)
   assert.equal(await run('window.ozlNy27History.set("yes").then(()=>false,()=>true)'),true)
   result.checks.push('distinct visible publisher switches, privacy notice, exact safe renderer capabilities')
   const hOn=()=>run(h+'.getAttribute("aria-checked")==="true"')
   const nOn=()=>run(n+'.getAttribute("aria-checked")==="true"')
   if(phase==='one'){
    assert.equal(await hOn(),false);assert.equal(await nOn(),false)
    await run(n+'.click()');await wait('now playing enabled',nOn)
    assert.equal(await hOn(),false)
    await run(h+'.click()');await wait('history enabled',hOn)
    await run(n+'.click()');await wait('now playing disabled',async()=>!(await nOn()))
    assert.equal(await hOn(),true)
    result.checks.push('two real Go control pipes respond independently; disabled by default')
   }else if(phase==='two'){
    assert.equal(await hOn(),true);assert.equal(await nOn(),false)
    await run(h+'.click()');await wait('history disabled',async()=>!(await hOn()))
    result.checks.push('history choice survived restart without enabling now-playing, disabling persisted')
    assert.equal((await run('window.ozlNy27History.set(true)')).accepted,true)
    assert.equal((await run('window.ozlNy27NowPlaying.set(true)')).accepted,true)
    const r=await run('window.ozlNy27PublisherKey.save("offline_history_fixture_key_"+"a".repeat(32))')
    assert.equal(r.code,'restart-required')
    assert.equal((await run('window.ozlNy27History.set(true)')).accepted,false)
    assert.equal((await run('window.ozlNy27NowPlaying.get()')).report.enabled,false)
    const encrypted=fs.readFileSync(path.join(profile,'ny27-now-playing-publisher.dpapi'))
    assert.equal(encrypted.includes(Buffer.from('offline_history_fixture_key_')),false)
    result.checks.push('rotating a synthetic key via Windows DPAPI stops both controls and blocks premature re-enabling')
   }else{
    assert.equal(await hOn(),false);assert.equal(await nOn(),false)
    assert.equal((await run('window.ozlNy27History.get()')).report.configured,true)
    assert.equal((await run('window.ozlNy27History.set(true)')).accepted,true)
    assert.equal((await run('window.ozlNy27NowPlaying.set(true)')).accepted,true)
    assert.equal((await run('window.ozlNy27PublisherKey.clear()')).code,'removed')
    assert.equal((await run('window.ozlNy27History.get()')).report.configured,false)
    assert.equal((await run('window.ozlNy27NowPlaying.get()')).report.enabled,false)
    assert.equal(fs.existsSync(path.join(profile,'ny27-now-playing-publisher.dpapi')),false)
    result.checks.push('rewrapped key opens on restart without stale consent; clearing removes protected key and disables both')
   }
   await run(q('#ny27-history-label')+'.scrollIntoView({block:"center"})')
   await w.webContents.capturePage(undefined,{stayHidden:true});await sleep(400)
   const shot=(await w.webContents.capturePage(undefined,{stayHidden:true})).toPNG()
   if(shot.length>1000)fs.writeFileSync(path.join(qa,'history-desktop-'+phase+'.png'),shot)
   finish()
  }catch(e){finish(e)}
 })
})
require(path.join(resources,'app.asar','main.cjs'))
