'use strict'

// Synthetic Windows key + DPAPI + exact preload + Studio renderer. No site,
// stream, DNS, device or Go bridge traffic is allowed in this test.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { randomBytes } = require('node:crypto')
const { app, BrowserWindow, ipcMain, safeStorage, session } = require('electron')
const { bridgeChildEnv } = require('../bridge.cjs')
const { secureSession, lockNavigation } = require('../policy.cjs')
const { createNy27AdminVault } = require('../ny27-admin-vault.cjs')
const { createPublisherKeyVault, createPublisherKeyControl, loadPublisherKey,
  registerPublisherKeyIpc, storageName } = require('../ny27-publisher-key.cjs')

assert.equal(process.platform, 'win32')
assert.equal(process.versions.electron, '45.8.1')
const stage = fs.realpathSync(process.env.OZL_PUBLISHER_STAGE)
const temp = fs.realpathSync(os.tmpdir())
assert.equal(path.dirname(stage).toLowerCase(), temp.toLowerCase())
assert.match(path.basename(stage), /^ozl-ny27-publisher-intake-[0-9a-f]+$/)
const profile = fs.mkdtempSync(path.join(stage,'publisher-window-'))
const web = path.join(stage,'web')
const syntheticStatus = JSON.parse(fs.readFileSync(path.join(stage,'tests/installed-060-status.json'),'utf8'))
const token = randomBytes(36).toString('base64url')
let server, vite, origin, dispose, fixtureWindow
const wrongTraffic = [], windows = []
app.setName('Studio publisher credential QA only')
app.setPath('userData',profile)
app.setPath('sessionData',profile)
app.enableSandbox()
app.on('window-all-closed',()=>{})
for(const flag of ['disable-background-networking','disable-component-update','disable-sync','no-proxy-server']) {
  app.commandLine.appendSwitch(flag)
}
app.commandLine.appendSwitch('host-resolver-rules','MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost')

async function startLocal() {
  const { createServer } = await import(pathToFileURL(path.join(web,'node_modules/vite/dist/node/index.js')).href)
  const { default: vue } = await import(pathToFileURL(path.join(web,'node_modules/@vitejs/plugin-vue/dist/index.mjs')).href)
  vite = await createServer({ root:web, configFile:false, appType:'custom', plugins:[vue()],
    server:{middlewareMode:true,hmr:false} })
  const shell = fs.readFileSync(path.join(web,'index.html'),'utf8')
  server = http.createServer(async (req,res)=>{
    if(req.socket.remoteAddress!=='127.0.0.1'||req.headers.host!==new URL(origin).host||req.method!=='GET'){
      wrongTraffic.push(req.method); return res.writeHead(403).end()
    }
    if(req.url.startsWith('/api/')){
      const body=req.url==='/api/status'?{...syntheticStatus,running:false}:req.url==='/api/profiles'?[]:
        req.url==='/api/info'?{version:'publisher fixture'}:null
      if(!body){wrongTraffic.push(req.url);return res.writeHead(404).end()}
      return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(body))
    }
    if(req.url==='/'){
      try {
        const index=await vite.transformIndexHtml('/',shell)
        return res.writeHead(200,{'Content-Type':'text/html','Cache-Control':'no-store'}).end(index)
      } catch { return res.writeHead(500).end() }
    }
    return vite.middlewares(req,res,()=>res.writeHead(404).end())
  })
  await new Promise((r,j)=>{server.once('error',j);server.listen(0,'127.0.0.1',r)})
  origin='http://127.0.0.1:'+server.address().port
}
const elem = s => 'document.querySelector('+JSON.stringify(s)+')'
const qs = '.rail__btn[aria-label="Заказы NY27"],.rail__btn[aria-label="NY27 requests"]'
const field = elem('#ny27-publisher-key')
const status = elem('#ny27-publisher-key-status')
const button = elem('.ny27-publisher-key__row button[type="submit"]')
const toggle = elem('button[role="switch"][aria-labelledby="ny27-now-playing-label"]')
const keyChannel = 'ny27-now-playing-key'

function createRuntime(configured) {
  let enabled=false
  const history=[]
  const report=()=>({accepted:true, report:{ configured, enabled,
    state:!configured?'not-configured':enabled?'waiting':'disabled' }})
  return {
    history, enabled:()=>enabled,
    get:async()=>report(),
    set:async value=>{
      assert.equal(typeof value,'boolean')
      if(value) assert(configured)
      enabled=value
      history.push(enabled)
      return report()
    },
  }
}
async function run() {
  await startLocal()
  assert(await safeStorage.isAsyncEncryptionAvailable())
  const admin = createNy27AdminVault(profile,safeStorage)
  const unrelated = await admin.prepare(randomBytes(32).toString('base64url'))
  await unrelated.commit()
  await unrelated.discard()
  const vault = createPublisherKeyVault(profile,safeStorage)
  assert.deepEqual(await loadPublisherKey(vault),{code:'idle'})
  const isolated=session.fromPartition('publisher-qa-native',{cache:false})
  secureSession(isolated,()=>origin)
  ipcMain.handle('ny27-orders:list',()=>({ok:false,code:'not-configured'}))
  async function windowFor(runtime, boot, preload=true) {
    dispose?.()
    const w=new BrowserWindow({show:false,width:1200,height:760,webPreferences:{
      session:isolated,sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false,
      ...(preload?{preload:path.resolve(__dirname,'../preload.cjs')}:{})
    }})
    windows.push(w)
    lockNavigation(w.webContents,origin)
    w.webContents.setWindowOpenHandler(()=>({action:'deny'}))
    if(preload){
      const control=createPublisherKeyControl(vault,runtime,boot)
      const unhook=registerPublisherKeyIpc(ipcMain,w.webContents,origin,control)
      ipcMain.handle('ny27-now-playing:get',()=>control.publishing())
      ipcMain.handle('ny27-now-playing:set',(_event,enabled)=>control.setPublishing(enabled))
      dispose=()=>{
        unhook()
        ipcMain.removeHandler('ny27-now-playing:get')
        ipcMain.removeHandler('ny27-now-playing:set')
      }
    }
    const js=code=>w.webContents.executeJavaScript(code,true)
    const until=async (predicate, label)=>{
      for(const end=Date.now()+9000;Date.now()<end;){
        if(await js(predicate))return
        await new Promise(r=>setTimeout(r,45))
      }
      throw Error('Timed out: '+label)
    }
    const click=async selector=>{
      await until('!!'+elem(selector),selector)
      await js(elem(selector)+'.click()')
    }
    await w.loadURL(origin+'/')
    await click(qs)
    return {w,js,until,click}
  }
  const before=createRuntime(false)
  const first=await windowFor(before,'idle')
  await first.until(toggle+'?.disabled===true','missing token leaves existing publisher switch disabled')
  await first.click('.ny27-publisher-key summary')
  await first.until('!!'+field+'&&!'+field+'.disabled','masked publisher key control available')
  assert.equal(await first.js(field+'.type'),'password')
  assert.deepEqual(await first.js('Object.keys(window.ozlNy27PublisherKey).sort()'),['clear','get','save'])
  const paste=async raw=>first.js("(() => {const d=new DataTransfer(); d.setData('text/plain',"+JSON.stringify(raw)+");"+
    field+".dispatchEvent(new ClipboardEvent('paste',{clipboardData:d,bubbles:true,cancelable:true}));})()")
  await paste('https://invalid.example/key='+token)
  assert.equal(await first.js(button+'.disabled'),true)
  assert.equal(await first.js(field+'.value.length'),0)
  await paste('\uFEFF   '+token+'\r\n')
  assert.equal(await first.js(button+'.disabled'),false)
  await first.js(button+'.click()')
  await first.until(status+".dataset.keyState==='restart-required'",'DPAPI save visible; no implicit publisher enable')
  assert.equal(await first.js(field+'.value.length'),0)
  assert.equal(await first.js("JSON.stringify(localStorage).includes("+JSON.stringify(token)+")"),false)
  assert.equal(await first.js(toggle+'.disabled'),true)
  assert.deepEqual(before.history,[])
  assert(!fs.readFileSync(path.join(profile,storageName)).includes(Buffer.from(token)))
  assert(await admin.exists())
  first.w.setSize(375,667)
  await first.until("innerWidth<=400 && document.documentElement.scrollWidth<=innerWidth",'masked key controls fit a narrow viewport')
  first.w.setSize(1200,760)
  if(process.env.OZL_PUBLISHER_QA_CAPTURE==='1'){
    await first.js(status+'.scrollIntoView({block:"center"});true')
    await first.w.webContents.capturePage(undefined,{stayHidden:true})
    await new Promise(r=>setTimeout(r,250))
    const png=await first.w.webContents.capturePage(undefined,{stayHidden:true})
    if(!png.isEmpty())fs.writeFileSync(path.join(stage,'publisher-key-mask.png'),png.toPNG())
  }

  const boot=await loadPublisherKey(vault)
  assert.equal(boot.code,'saved')
  const safeEnv = { FIXTURE: 'one local launch' }
  assert.equal(bridgeChildEnv(boot.launch,safeEnv,'win32').NY27_NOW_PLAYING_TOKEN===token,true)
  assert.equal(bridgeChildEnv(boot.launch,safeEnv,'darwin').NY27_NOW_PLAYING_TOKEN===undefined,true)
  first.w.destroy()
  const after=createRuntime(true)
  const reopened=await windowFor(after,boot.code)
  await reopened.until(toggle+'?.disabled===false','next launch enables the switch, not outbound publishing')
  assert.equal(await reopened.js(toggle+".getAttribute('aria-checked')"),'false')
  assert.deepEqual(after.history,[])
  await reopened.js(toggle+'.click()')
  await reopened.until(toggle+".getAttribute('aria-checked')==='true'",'only the explicit switch enables publishing')
  assert.deepEqual(after.history,[true])
  await reopened.click('.ny27-publisher-key summary')
  await reopened.click('.ny27-publisher-key__body > button')
  await reopened.until(status+".dataset.keyState==='removed'",'removed and paused current publisher')
  assert.deepEqual(after.history,[true,false])
  assert.equal(after.enabled(),false)
  assert.equal(await vault.exists(),false)
  assert(await admin.exists(), 'requests credentials remain independent')
  assert.equal((await reopened.js('window.ozlNy27NowPlaying.set(true)')).accepted,false)
  assert.deepEqual(after.history,[true,false])
  const browserOnly=await windowFor(after,'idle',false)
  assert.equal(await browserOnly.js('typeof window.ozlNy27PublisherKey'),'undefined')
  assert.equal(await browserOnly.js("!!document.querySelector('.ny27-publisher-key')"),false)
  assert.deepEqual(wrongTraffic,[])
  console.log('PASS Windows Electron 45.8.1 with actual DPAPI/preload/UI: separate publisher key, no early publication, next-launch load, explicit switch, live pause/local removal, no browser control, no device/site traffic.')
}
app.whenReady().then(run).catch(error=>{
  console.error(error.stack||error.message)
  process.exitCode=1
}).finally(async()=>{
  dispose?.()
  ipcMain.removeHandler('ny27-orders:list')
  for(const w of windows)if(!w.isDestroyed())w.destroy()
  if(vite)await vite.close()
  if(server)await new Promise(r=>{server.close(r);server.closeAllConnections()})
  app.exit(process.exitCode??0)
})
