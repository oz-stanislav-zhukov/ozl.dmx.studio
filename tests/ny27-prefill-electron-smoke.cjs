'use strict'

// Cross-app Electron QA using compiled Studio/site and mocks only. Run with Node:
// node tests/ny27-prefill-electron-smoke.cjs <Studio dist> <NY27 dist>
if (!process.versions.electron) {
  const { spawnSync } = require('node:child_process')
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path')
  const electron = process.env.NY27_QA_ELECTRON || require('../desktop/node_modules/electron')
  const temp = fs.realpathSync(os.tmpdir())
  const profile = fs.mkdtempSync(path.join(temp,'ozl-ny27-prefill-test-'))
  let status = 1
  try {
    const result = spawnSync(electron, [__filename, ...process.argv.slice(2)], {
      encoding:'utf8', windowsHide:true, timeout:45000,
      env: { ...process.env, ELECTRON_RUN_AS_NODE:undefined, NY27_QA_PROFILE:profile },
    })
    if (result.stdout) process.stdout.write(result.stdout)
    if (result.stderr) process.stderr.write(result.stderr)
    if (result.error) throw result.error
    status = result.status ?? 1
  } finally {
    const resolved = fs.realpathSync(profile)
    if (path.dirname(resolved)===temp && /^ozl-ny27-prefill-test-[a-z0-9]+$/i.test(path.basename(resolved))) {
      try { fs.rmSync(resolved,{recursive:true,force:true,maxRetries:5,retryDelay:120}) } catch {}
    }
  }
  process.exit(status)
}

const { app, BrowserWindow, session } = require('electron')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const fsp = require('node:fs/promises')
const path = require('node:path')
const { createServer } = require('node:http')
const { secureSession } = require('../desktop/policy.cjs')
const { NY27_ORIGIN, NY27_ADMIN_URL, NY27_TRACK_WINDOW, NY27_TRACK_CHANNEL, ny27WindowOptions,
  secureNy27Session, lockNy27Window } = require('../desktop/ny27.cjs')

app.enableSandbox()
app.commandLine.appendSwitch('headless')
app.commandLine.appendSwitch('disable-gpu')
app.commandLine.appendSwitch('disable-background-networking')
app.commandLine.appendSwitch('disable-component-update')
app.commandLine.appendSwitch('no-proxy-server')
app.commandLine.appendSwitch('disable-sync')
const profile = process.env.NY27_QA_PROFILE
if (!profile) throw Error('Run this smoke with Node and its temporary profile wrapper.')
app.setPath('userData', profile)
app.setPath('sessionData', profile)

const [studioArg, siteArg] = process.argv.slice(2)
if (!studioArg || !siteArg) throw Error('Pass <Studio dist> <NY27 dist>')
const studio = fs.realpathSync(studioArg), site = fs.realpathSync(siteArg)

const title = 'Sky & Horizon (Extended Mix)', artist = 'Zoë Nova'
const row = { id:48, title, artist, name:'private request author', status:'queued', revision:3, createdAt:'2026-12-18T00:00:00Z' }
const studioRequests=[], siteRequests=[], windows=[]
let fixtureLogins=0
const mime={'.html':'text/html;charset=utf-8','.css':'text/css','.js':'text/javascript;charset=utf-8','.woff':'font/woff','.woff2':'font/woff2'}
const sleep = ms => new Promise(resolve=>setTimeout(resolve,ms))
const text = (value, code=200) => new Response(JSON.stringify(value), {status:code,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}})
const bodyOf = response => response.arrayBuffer().then(Buffer.from)

async function staticAsset(root, route) {
  const rel = route==='/' || route==='/admin' ? 'index.html'
    : /^\/assets\/[a-zA-Z0-9_.-]+$/.test(route) ? route.slice(1) : null
  if (!rel) return new Response(null,{status:404})
  try {
    const buffer=await fsp.readFile(path.join(root,rel))
    return new Response(buffer,{status:200,headers:{'Content-Type':mime[path.extname(rel)] || 'application/octet-stream'}})
  } catch { return new Response(null,{status:404}) }
}

async function until(check,label,wait=9000) {
  for(const end=Date.now()+wait;Date.now()<end;){
    const value=await check()
    if(value)return value
    await sleep(60)
  }
  throw Error('Timed out: '+label)
}
const render = (win, code, gesture=false) => win.webContents.executeJavaScript(code,gesture)
const query = selector => 'document.querySelector('+JSON.stringify(selector)+')'
const exists = (win,sel) => until(()=>render(win,'!!'+query(sel)),sel)
const click = (win,sel) => render(win,query(sel)+'.click()',true)
const readyTrack = '[data-admin-studio-search]'
const copiedTrack = '[data-admin-copy-track]'
const readyStudio = '[data-query-title]'

function mirrorSite(s, mode) {
  secureNy27Session(s)
  s.protocol.handle('https', async request => {
    const u = new URL(request.url)
    if(u.origin!==NY27_ORIGIN) return new Response(null,{status:403})
    if(u.pathname==='/api/admin/session' && request.method==='POST'){
      const credentials=await request.json()
      assert.deepEqual(credentials,{password:'mock-explicit-sign-in'})
      mode.authenticated=true
      fixtureLogins++
      return text({configured:true,authenticated:true,csrf:'mock-not-a-real-token'})
    }
    if(request.method!=='GET'){siteRequests.push({method:request.method,path:u.pathname});return text({error:'blocked'},405)}
    if(u.pathname==='/api/admin/session') return text({configured:true,authenticated:mode.authenticated,csrf:'mock-not-a-real-token'})
    if(u.pathname==='/api/admin/requests'){
      if(!mode.authenticated) return text({error:'login_required'},401)
      return text({requests:[row]})
    }
    if(u.pathname.startsWith('/api/'))return text({status:'offline',player:null})
    return staticAsset(site,u.pathname)
  })
}

async function start() {
  const server=createServer(async(req,res)=>{
    const u=new URL(req.url,'http://127.0.0.1')
    let output
    if(req.method!=='GET'){studioRequests.push({method:req.method,path:u.pathname});output=text({error:'blocked'},405)}
    else if(u.pathname==='/api/info')output=text({version:'test'})
    else if(u.pathname==='/api/status')output=text({error:'Numark intentionally offline'},503)
    else if(u.pathname==='/api/profiles')output=text([])
    else if(u.pathname.startsWith('/api/')){studioRequests.push({method:req.method,path:u.pathname});output=text({error:'unknown'},404)}
    else output=await staticAsset(studio,u.pathname)
    res.writeHead(output.status,Object.fromEntries(output.headers))
    res.end(await bodyOf(output))
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const origin='http://127.0.0.1:'+server.address().port
  try{
    const localSession=session.fromPartition('prefill-test-studio')
    secureSession(localSession,()=>origin)
    const parent=new BrowserWindow({show:false,width:960,height:720,webPreferences:{
      sandbox:true,contextIsolation:true,nodeIntegration:false,session:localSession,
      preload:path.resolve(__dirname,'../desktop/preload.cjs'),
    }})
    windows.push(parent)
    await parent.loadURL(origin+'/')
    await exists(parent,'.rail__btn[aria-label="Обзор"]')
    assert.equal(await render(parent,'typeof window.ozlNy27Requests?.onPrefill'),'function')

    const mode={authenticated:false}
    const isolated=session.fromPartition('prefill-test-https-ny27')
    mirrorSite(isolated,mode)
    const admin=new BrowserWindow(ny27WindowOptions(parent,isolated))
    windows.push(admin)
    const seen=[], details=[], keyEvents=[]
    const register=admin.webContents.setWindowOpenHandler.bind(admin.webContents)
    admin.webContents.setWindowOpenHandler=handler=>register(input=>{
      details.push({disposition:input.disposition, url:input.url, referrer:input.referrer?.url})
      return handler(input)
    })
    // Windows are all hidden. Simulate foreground eligibility without touching
    // the user's actual window or profile. Inputs below still use the real page.
    admin.isFocused=()=>true
    lockNy27Window(admin,NY27_ORIGIN,track=>{
      seen.push(track)
      parent.webContents.send(NY27_TRACK_CHANNEL,track)
    })
    await admin.loadURL(NY27_TRACK_WINDOW)
    await exists(admin,'.admin__login')
    assert.equal(await render(admin,'!!'+query(readyTrack)),false)
    assert.equal(await render(admin,'typeof window.ozlNy27Requests'),'undefined')

    await render(admin,"document.querySelector('.admin__login input').value='mock-explicit-sign-in';document.querySelector('.admin__login input').dispatchEvent(new Event('input',{bubbles:true}))")
    await click(admin,'.admin__login button')
    await exists(admin,readyTrack).catch(async error => {
      console.error(admin.webContents.getURL(), await render(admin,"document.querySelector('.admin')?.innerText"))
      throw error
    })
    assert.equal(admin.webContents.getURL(),NY27_TRACK_WINDOW)
    assert((await render(admin,query(readyTrack)+'.href')).startsWith(NY27_ADMIN_URL+'#ny27-studio-track-v1?'))
    await click(admin,readyTrack) // script cannot mint a native input event
    assert.equal(seen.length,0)
    let nativeMouse=false
    admin.webContents.once('before-mouse-event',()=>{nativeMouse=true})
    admin.webContents.debugger.attach('1.3')
    const where=await render(admin,'(() => {const r='+query(readyTrack)+'.getBoundingClientRect();return {x: Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)};})()')
    const mouse=type=>admin.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{...where,type,button:'left',clickCount:1})
    await mouse('mousePressed')
    await mouse('mouseReleased')
    await sleep(300)
    const consumedNativeClick = seen.length === 1
    if(!consumedNativeClick) throw Error('Native mouse gesture failed; popup dispositions: '+details.join(','))
    assert.deepEqual(seen,[{title,artist}])
    await exists(parent,'[data-request-prefilled]')
    assert.equal(await render(parent,query(readyStudio)+'.value'),title)
    assert.equal(await render(parent,query('[data-query-artist]')+'.value'),artist)
    assert.equal(await render(parent,'!!'+query('[data-match]')),false)
    assert.equal(await render(parent,'!!'+query('[data-staged]')),false)
    admin.webContents.on('before-input-event',(_event,input)=>keyEvents.push(input))
    await render(admin, query(readyTrack)+'.focus()')
    await admin.webContents.debugger.sendCommand('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13})
    await admin.webContents.debugger.sendCommand('Input.dispatchKeyEvent',{type:'char',key:'Enter',code:'Enter',text:'\r',unmodifiedText:'\r',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13})
    await admin.webContents.debugger.sendCommand('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13})
    await until(()=>seen.length===2,'native keyboard activation',2500).catch(async error=>{
      console.error('keyboard QA diagnostic', JSON.stringify({detail:details,keys:keyEvents,
        focus:await render(admin,'document.activeElement?.outerHTML')}))
      throw error
    })
    assert.deepEqual(seen[1], {title,artist})
    admin.webContents.debugger.detach()

    // Normal browser-style Admin and clipboard fallback. Stub clipboard so the
    // test never changes the user's clipboard.
    const browserSession=session.fromPartition('prefill-test-ny27-browser')
    mirrorSite(browserSession,{authenticated:true})
    const browser=new BrowserWindow(ny27WindowOptions(parent,browserSession))
    windows.push(browser)
    lockNy27Window(browser)
    await browser.loadURL(NY27_ADMIN_URL)
    await exists(browser,copiedTrack)
    assert.equal(await render(browser,'!!'+query(readyTrack)),false)
    await render(browser,"Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async value=>{window.qaCopy=value}}})")
    await click(browser,copiedTrack)
    const copied=await until(()=>render(browser,'window.qaCopy'),'explicit clipboard copy')
    assert.equal(copied,title+'\n'+artist)
    await render(browser,"Object.defineProperty(navigator,'clipboard',{value:{writeText:async ()=>{throw new Error('mock permission denied')}}})")
    await click(browser,copiedTrack)
    await exists(browser,'.admin-track-handoff__fallback')
    assert.equal(await render(browser,query('.admin-track-handoff__fallback')+'.value'),copied)

    await click(parent,'[data-paste-request] summary')
    const plain='Other title\nOther artist'
    await render(parent,query('[data-paste-track]')+'.value='+JSON.stringify(plain)+';'+query('[data-paste-track]')+".dispatchEvent(new Event('input',{bubbles:true}))")
    await click(parent,'[data-fill-track]')
    assert.equal(await render(parent,query(readyStudio)+'.value'),'Other title')
    assert.equal(await render(parent,query('[data-query-artist]')+'.value'),'Other artist')
    assert.equal(await render(parent,'!!'+query('[data-match]')),false)
    assert.deepEqual(studioRequests,[])
    assert.deepEqual(siteRequests,[])
    assert.equal(fixtureLogins,1)
    console.log('PASS actual Electron cross-window Admin -> Studio prefill, browser copy -> local paste; Admin is isolated; no writes or real network.')
    assert(nativeMouse)
    console.log('PASS real Chromium mouse and Enter host events; no-clipboard-permission fallback exposes only two plain fields.')
  } finally {
    for(const win of windows)if(!win.isDestroyed())win.destroy()
    server.closeAllConnections();server.close()
  }
}

app.whenReady().then(start).then(()=>app.exit(0)).catch(error=>{
  console.error(error)
  app.exit(1)
})

