'use strict'

// Native Electron fixture only. Both the Console and its one verified fake
// import target are disposable loopback mocks. No production transport wiring.
if (!process.versions.electron) {
  const fs=require('node:fs'), os=require('node:os'), path=require('node:path')
  const {spawnSync}=require('node:child_process')
  const exe=process.env.NY27_QA_ELECTRON || require('../desktop/node_modules/electron')
  const temp=fs.realpathSync(os.tmpdir())
  const profile=fs.mkdtempSync(path.join(temp,'ozl-r4-native-stage-'))
  let code=1
  try {
    const child=spawnSync(exe,[__filename],{windowsHide:true,encoding:'utf8',timeout:45000,
      env:{...process.env,ELECTRON_RUN_AS_NODE:undefined, R4_NATIVE_TEST_PROFILE:profile}})
    if(child.stdout)process.stdout.write(child.stdout)
    if(child.stderr)process.stderr.write(child.stderr)
    if(child.error)throw child.error
    code=child.status??1
  } finally {
    const checked=fs.realpathSync(profile)
    if(path.dirname(checked)===temp&&/^ozl-r4-native-stage-[a-z0-9]+$/i.test(path.basename(checked))) {
      try{fs.rmSync(checked,{recursive:true,force:true,maxRetries:4,retryDelay:150})}catch{}
    }
  }
  process.exit(code)
}

const {app,BrowserWindow,session}=require('electron')
const assert=require('node:assert/strict')
const {createServer}=require('node:http')
const {bindNativeR4Staging,normalizeApprovedOrigin}=require('../desktop/experiments/ny27-engine-console-r4.cjs')
const {secureSession,lockNavigation}=require('../desktop/policy.cjs')
const profile=process.env.R4_NATIVE_TEST_PROFILE
if(!profile)throw Error('Use the Node QA launcher.')
app.enableSandbox()
app.setPath('userData',profile)
app.setPath('sessionData',profile)
for(const flag of ['headless','disable-gpu','disable-background-networking','disable-component-update','no-proxy-server'])app.commandLine.appendSwitch(flag)

const secret='disposable-fixture-only'
const auth='stream_sync=disposable-owner-session'
const drive={name:'Fixture USB',kind:'usb',free:456000000,total:987000000,path:'/media/fixture'}
const savedRelative='Wi-Fi Drop/NY27 Requests/Artist - Track (2).mp3'
const id='drop:'+drive.path+'/'+savedRelative
const newJob={id:'fixture-new-job',sessionId:'wifi-drop',track:{id},playlist:'NY27 Requests',state:'queued'}
const jobs=[{...newJob,id:'fixture-old-job',state:'done',trackId:72}]
const windows=[], unrelated=[]
let redirects=0, posts=0, driveReads=0, logins=0, withdraw=false, unsupportedRedirect=false
let verifiedFixtureGate=false
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
async function until(check,label) {
  for(const end=Date.now()+7000;Date.now()<end;){
    const data=await check()
    if(data)return data
    await sleep(50)
  }
  throw Error('Timed out: '+label)
}
function json(res,value,code=200) {
  res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify(value))
}
async function bytes(req,max) {
  const pieces=[];let size=0
  for await(const chunk of req){size+=chunk.length;assert(size<=max);pieces.push(chunk)}
  return Buffer.concat(pieces)
}

async function start() {
  const {taggedMp3,localFile}=await import('./ny27-requests-fixtures.mjs')
  const {indexLocalTracks}=await import('../web/src/components/ny27requests/ny27LocalLibrary.ts')
  const {makeEngineDropFlow}=await import('../web/src/components/ny27requests/ny27EngineDrop.ts')
  const {exactR4DropJob,parseR4DropReply}=await import('../web/src/components/ny27requests/ny27R4Contract.ts')
  const audio=taggedMp3('Track','Artist','Extended Mix')
  let origin
  const server=createServer(async(req,res)=>{
    try {
      const u=new URL(req.url,origin)
      const signed=!withdraw&&req.headers.cookie?.split(/;\s*/).includes(auth)
      if(u.pathname==='/test-redirect-followed'){redirects++;return json(res,{status:'wrong'},400)}
      if(u.pathname==='/'&&req.method==='GET'){
        res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'})
        res.end(signed?'<main data-fixture-authorized>Fixture Console</main>':
          '<form method="post" action="/login"><input aria-label="Fixture code" name="code"><button>Sign in to fixture</button></form>')
        return
      }
      if(u.pathname==='/login'&&req.method==='POST'){
        const body=new URLSearchParams(String(await bytes(req,4096)))
        assert.equal(body.get('code'),secret)
        logins++
        res.writeHead(303,{Location:'/', 'Set-Cookie':auth+'; Path=/; HttpOnly; SameSite=Strict'}).end()
        return
      }
      if(!signed)return json(res,{error:'console login required'},401)
      if(u.pathname==='/api/drives'&&req.method==='GET'){
        driveReads++
        if(unsupportedRedirect){res.writeHead(302,{Location:'/test-redirect-followed'}).end();return}
        return json(res,[drive])
      }
      if(u.pathname==='/api/jobs'&&req.method==='GET')return json(res,{jobs})
      if(u.pathname==='/api/drop'&&req.method==='POST'){
        // Endpoint in the test server, not a compatibility claim for a stock
        // mounted drive. Only the isolated simulator supplies this attestation.
        assert(verifiedFixtureGate)
        assert.equal(req.headers.origin,origin)
        assert.deepEqual([...u.searchParams],[['drive',drive.name],['playlist','NY27 Requests']])
        const body=await bytes(req,64*1024)
        const form=await new Response(body,{headers:{'Content-Type':req.headers['content-type']}}).formData()
        assert.deepEqual([...form.keys()],['file'])
        const file=form.get('file')
        assert.equal(file.name,'Artist - Track.mp3')
        assert.equal(file.type,'audio/mpeg')
        assert.deepEqual(Buffer.from(await file.arrayBuffer()),audio)
        posts++
        jobs.push(newJob)
        return json(res,{saved:[savedRelative],imported:1})
      }
      unrelated.push({method:req.method,path:u.pathname})
      return json(res,{error:'not a fixture route'},404)
    } catch(error) {
      console.error(error)
      if(!res.headersSent)json(res,{error:'fixture assertion failed'},500)
      else res.end()
    }
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  origin='http://127.0.0.1:'+server.address().port

  function newConsole(name) {
    const s=session.fromPartition(name,{cache:false})
    secureSession(s,()=>origin)
    const w=new BrowserWindow({show:false,webPreferences:{session:s,sandbox:true,contextIsolation:true,
      nodeIntegration:false,webSecurity:true,webviewTag:false,devTools:false}})
    windows.push(w)
    lockNavigation(w.webContents,origin)
    w.webContents.setWindowOpenHandler(()=>({action:'deny'}))
    return {w,s}
  }

  try {
    const {w,s}=newConsole('fixture-r4-owner')
    assert.equal(normalizeApprovedOrigin(origin),origin)
    for(const raw of [origin+'/api/drives',origin+'?evil=1',origin+'#frag','http://localhost:8000','file:///C:/file',
      'https://example.invalid:444','http://127.0.0.1.attacker.invalid:8080','http://a@127.0.0.1:8080']) {
      assert.equal(normalizeApprovedOrigin(raw),null)
    }
    await w.loadURL(origin+'/')
    const staging=bindNativeR4Staging({approvedOrigin:origin,ownerWindow:w,ownerSession:s})
    const initial=await staging.inspect()
    if(initial.reason!=='sign-in') {
      const raw=await s.fetch(origin+'/api/drives',{method:'GET',cache:'no-store',credentials:'include',
        redirect:'error',bypassCustomProtocolHandlers:true,headers:{Accept:'application/json'}})
        .then(response=>({status:response.status,url:response.url,redirected:response.redirected,kind:response.type}))
        .catch(error=>({error:error.message}))
      console.error('fixture diagnostics',JSON.stringify({initial,here:w.webContents.getURL(),origin,storage:s.storagePath,raw}))
    }
    assert.equal(initial.reason,'sign-in')
    assert.throws(()=>bindNativeR4Staging({approvedOrigin:origin,ownerWindow:w,ownerSession:session.defaultSession}))
    const track=(await indexLocalTracks([localFile('Private folder/Artist - Track.mp3',audio)])).tracks[0]
    const chosen=await staging.confirmLocalStage({filename:track.filename,audio:track.file})
    assert.deepEqual(chosen,{sourceState:'staged-only', filename:'Artist - Track.mp3',bytes:audio.length,
      playlist:'NY27 Requests',audioType:'audio/mpeg',reason:'analyzer-unverified'})
    assert.equal(await staging.confirmLocalStage({filename:'C:\\private\\wrong.mp3',audio:track.file}),null)
    assert.equal(await staging.confirmLocalStage({filename:'wrong.mp3',audio:new Blob(['renamed text'])}),null)
    assert.equal(posts,0)

    const signed=w.webContents.executeJavaScript(
      "document.querySelector('input').value="+JSON.stringify(secret)+";document.querySelector('button').click()",true)
    await signed.catch(()=>{})
    await until(()=>w.webContents.executeJavaScript('!!document.querySelector("[data-fixture-authorized]")').catch(()=>false),'owner UI sign-in')
    const inspected=await staging.inspect()
    assert.equal(inspected.authenticated,true)
    assert.equal(inspected.ready,false)
    assert.equal(inspected.reason,'analyzer-unverified')
    assert.equal(inspected.drives.length,1)
    assert(!JSON.stringify(inspected).includes(drive.path))
    assert.deepEqual(staging.reviewDrive(inspected.drives[0].id),
      {label:drive.name,playlist:'NY27 Requests',ready:false,reason:'analyzer-unverified'})
    assert.equal(posts,0)

    const guest=newConsole('fixture-r4-separated')
    await guest.w.loadURL(origin+'/')
    const separate=bindNativeR4Staging({approvedOrigin:origin,ownerWindow:guest.w,ownerSession:guest.s})
    assert.equal((await separate.inspect()).reason,'sign-in')
    separate.close()
    unsupportedRedirect=true
    assert.equal((await staging.inspect()).ready,false)
    assert.equal(redirects,0)
    unsupportedRedirect=false

    // Independent test-only adapter. Neither this mocked, attested target nor
    // its POST client ships. The actual r4 candidate above remains no-write.
    verifiedFixtureGate=true
    const fixed=(suffix,options={})=>s.fetch(origin+suffix,{
      credentials:'include',redirect:'error',cache:'no-store',bypassCustomProtocolHandlers:true,...options})
    const proofs=new Map()
    const now=()=>1000
    const flow=makeEngineDropFlow({
      async inspect(){
        const probe=await staging.inspect()
        if(!verifiedFixtureGate||!probe.authenticated) return {status:'blocked',reason:'analyzer'}
        return {status:'ready',operatorConsole:true,analyzerTarget:true,checkedAt:now(),
          playlist:'NY27 Requests',driveId:'mock-drive',driveLabel:drive.name}
      },
      async send(input){
        assert.equal(input.playlist,'NY27 Requests')
        assert.equal(input.driveId,'mock-drive')
        const old=await (await fixed('/api/jobs')).json()
        const multipart=new FormData()
        multipart.append('file',input.audio.slice(0,input.audio.size,'audio/mpeg'),input.filename)
        const params=new URLSearchParams({drive:drive.name,playlist:input.playlist})
        const response=await fixed('/api/drop?'+params,{method:'POST',headers:{Origin:origin},body:multipart})
        const parsed=parseR4DropReply(await response.json())
        assert.equal(response.status,200)
        assert(parsed)
        proofs.set(input.attemptId,{preUploadIds:new Set(old.jobs.map(j=>j.id)),path:parsed.savedRelative})
        return {attemptId:input.attemptId,driveId:input.driveId,playlist:input.playlist,saved:true,queued:parsed.queued}
      },
      async inspectAttempt(input){
        const stored=proofs.get(input.attemptId)
        if(!stored)return null
        const result=await fixed('/api/jobs')
        if(!result.ok)return null
        const job=exactR4DropJob(await result.json(),{drivePath:drive.path,savedRelative:stored.path,preUploadIds:stored.preUploadIds})
        return {attemptId:input.attemptId,driveId:input.driveId,playlist:input.playlist,saved:true,queued:true,job}
      },
    },{now})
    const gate=await flow.inspect()
    assert.equal((await flow.send(track,gate)).phase,'queued')
    assert.equal(posts,1)
    newJob.state='analyzing'
    assert.equal((await flow.refresh(track)).phase,'analyzing')
    newJob.state='done'
    assert.equal((await flow.refresh(track)).phase,'analyzing')
    newJob.trackId=16
    assert.equal((await flow.refresh(track)).phase,'confirmed')
    assert.equal(await flow.send(track,gate),null)
    assert.equal(posts,1)
    withdraw=true
    assert.equal((await staging.inspect()).reason,'sign-in')
    staging.close()
    assert.equal((await staging.inspect()).reason,'console')
    assert.equal(logins,1)
    assert(driveReads>=3)
    assert.deepEqual(unrelated,[])
    console.log('PASS actual Electron owner Console login and private session.fetch; exact loopback /api/drives, separate session unsigned, redirected GET not followed, r4 staging only.')
    console.log('PASS only isolated fixture gate enabled one multipart POST; matching new done+trackId confirmed; no retry or real device calls.')
  } finally {
    for(const w of windows)if(!w.isDestroyed())w.destroy()
    server.closeAllConnections();server.close()
  }
}
app.whenReady().then(start).then(()=>app.exit(0)).catch(error=>{
  console.error(error)
  app.exit(1)
})
