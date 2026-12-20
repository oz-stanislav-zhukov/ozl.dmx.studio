// Mock only: no real EngineX sign-in, HTTP listener, cookie export or device access.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { localFile, taggedWave } from './ny27-requests-fixtures.mjs'
import { indexLocalTracks, NY27_PLAYLIST_NAME } from '../web/src/components/ny27requests/ny27LocalLibrary.ts'
import { makeEngineDropFlow } from '../web/src/components/ny27requests/ny27EngineDrop.ts'
import { exactR4DropJob, parseR4DropReply } from '../web/src/components/ny27requests/ny27R4Contract.ts'

const now = () => 7000
const drive = { name:'Library USB', kind:'usb', free:10, total:20, path:'/media/approved' }
const other = { name:'Storage only', kind:'usb', free:10, total:20, path:'/media/storage' }
const root = 'http://engine-console-fixture.invalid'
const sample = async ()=>(await indexLocalTracks([
  localFile('Selected local folder/Artist - Requested (Club Mix).wav', taggedWave()),
])).tracks[0]

function fakeConsole() {
  const consoleScope = {}, ny27Scope = {}
  const active = new WeakSet()
  const file = 'Wi-Fi Drop/NY27 Requests/Artist - Requested (Club Mix) (2).wav'
  const expected = 'drop:' + drive.path + '/' + file
  const fresh = { id:'new-job', sessionId:'wifi-drop', playlist:NY27_PLAYLIST_NAME, track:{id:expected}, state:'queued' }
  // An old exact-looking job must not stand in for the operator's new write.
  const jobs = [{...fresh, id:'old-job', state:'done', trackId:89}]
  let analyzerDrive = drive.name, saves = 0, failResponse = false
  const api = async (scope, request) => {
    const url = new URL(request.url)
    assert.equal(url.origin,root)
    if (scope!==consoleScope || !active.has(scope)) return Response.json({error:'unauthorized'},{status:401})
    if (url.pathname==='/api/drives' && request.method==='GET') return Response.json([drive,other])
    if (url.pathname==='/api/jobs' && request.method==='GET') return Response.json({jobs})
    assert.equal(url.pathname,'/api/drop')
    assert.equal(request.method,'POST')
    assert.equal(url.searchParams.size,2)
    assert.equal(url.searchParams.get('drive'),drive.name)
    assert.equal(url.searchParams.get('playlist'),NY27_PLAYLIST_NAME)
    const form = await request.formData()
    assert.deepEqual([...form.keys()],['file'])
    const clip = form.get('file')
    assert(clip instanceof Blob)
    assert.equal(clip.name,'Artist - Requested (Club Mix).wav')
    assert(!clip.name.includes('Selected local folder'))
    saves++
    jobs.push(fresh)
    if (failResponse) throw Error('response lost after saving')
    return Response.json({saved:[file],imported:1})
  }

  function normalizedProvider(scope, selection=drive.name) {
    const potential = new Map()
    const doGet = name => api(scope,new Request(root+name))
    return {
      async inspect() {
        const response=await doGet('/api/drives')
        if (response.status===401) return {status:'blocked',reason:'sign-in'}
        const drives=await response.json()
        if (!drives.some(item=>item.name===selection)) return {status:'blocked',reason:'drive'}
        // This confirmation comes from mock explicitly authenticated Console
        // state, not from assuming that the existence of a drive proves import.
        if (selection!==analyzerDrive) return {status:'blocked',reason:'analyzer'}
        return {status:'ready',driveId:'opaque-fixture',driveLabel:selection,operatorConsole:true,
          analyzerTarget:true,playlist:NY27_PLAYLIST_NAME,checkedAt:now()}
      },
      async send(input) {
        assert.equal(input.driveId,'opaque-fixture')
        assert.equal(input.playlist,NY27_PLAYLIST_NAME)
        const grant=await this.inspect()
        assert.equal(grant.status,'ready','protected session and exact analyzer target must still match')
        const baseline=await (await doGet('/api/jobs')).json()
        const before=new Set(baseline.jobs.map(j=>j.id))
        const form=new FormData()
        form.append('file',input.audio,input.filename)
        const params=new URLSearchParams({drive:selection,playlist:input.playlist})
        const response=await api(scope,new Request(root+'/api/drop?'+params,{method:'POST',body:form}))
        const saved=parseR4DropReply(await response.json())
        if (!saved) throw Error('nothing can be confirmed')
        potential.set(input.attemptId,{saved,preUploadIds:before})
        return {attemptId:input.attemptId,driveId:input.driveId,playlist:input.playlist,saved:true,queued:saved.queued}
      },
      async inspectAttempt(input) {
        const state=potential.get(input.attemptId)
        if (!state) return null
        const response=await doGet('/api/jobs')
        if (!response.ok) return null
        const job=exactR4DropJob(await response.json(),{
          drivePath:drive.path,savedRelative:state.saved.savedRelative,preUploadIds:state.preUploadIds,priorJobId:state.matchedId,
        })
        if (job) state.matchedId=job.id
        return { attemptId:input.attemptId,driveId:input.driveId,playlist:input.playlist,saved:true,queued:state.saved.queued,job }
      },
    }
  }
  return { consoleScope,ny27Scope,api,normalizedProvider,fresh,
    authenticate: scope=>active.add(scope),
    mismatch:()=>{analyzerDrive=other.name},
    simulateLostResponse:()=>{failResponse=true},
    saves:()=>saves,
  }
}

test('only an authenticated, authorized Console scope with an already configured exact analyzer may prepare a write', async () => {
  const fake = fakeConsole()
  fake.authenticate(fake.ny27Scope)
  const remoteAdmin = makeEngineDropFlow(fake.normalizedProvider(fake.ny27Scope),{now})
  assert.deepEqual(await remoteAdmin.inspect(),{status:'blocked',reason:'sign-in'})
  const flow=makeEngineDropFlow(fake.normalizedProvider(fake.consoleScope),{now})
  assert.deepEqual(await flow.inspect(),{status:'blocked',reason:'sign-in'})
  fake.authenticate(fake.consoleScope)
  const wrong=makeEngineDropFlow(fake.normalizedProvider(fake.consoleScope,other.name),{now})
  assert.deepEqual(await wrong.inspect(),{status:'blocked',reason:'analyzer'})
  fake.mismatch()
  assert.deepEqual(await flow.inspect(),{status:'blocked',reason:'analyzer'})
  assert.equal(await flow.send(await sample(), await flow.inspect()),null)
  assert.equal(fake.saves(),0)
})

test('an authorized mock sends one exact multipart upload; only a matching new done job confirms import', async () => {
  const fake=fakeConsole()
  fake.authenticate(fake.consoleScope)
  const ui=makeEngineDropFlow(fake.normalizedProvider(fake.consoleScope),{now,nonce:()=> 'once'})
  const track=await sample()
  const target=await ui.inspect()
  assert.equal(target.status,'ready')
  assert.equal((await ui.send(track,target)).phase,'queued')
  assert.equal((await ui.refresh(track)).phase,'queued')
  fake.fresh.state='analyzing'
  assert.equal((await ui.refresh(track)).phase,'analyzing')
  fake.fresh.state='importing'
  assert.equal((await ui.refresh(track)).phase,'importing')
  fake.fresh.state='done'
  assert.equal((await ui.refresh(track)).phase,'importing')
  fake.fresh.trackId=9
  assert.equal((await ui.refresh(track)).phase,'confirmed')
  assert.equal(await ui.send(track,target),null)
  assert.equal(fake.saves(),1)
})

test('a loss after the file reaches the mock Console does not retry or claim import', async () => {
  const fake=fakeConsole()
  fake.authenticate(fake.consoleScope)
  fake.simulateLostResponse()
  const ui=makeEngineDropFlow(fake.normalizedProvider(fake.consoleScope),{now,nonce:()=> 'lost'})
  const track=await sample()
  const target=await ui.inspect()
  assert.equal((await ui.send(track,target)).phase,'unknown')
  assert.equal((await ui.refresh(track)).phase,'unknown')
  assert.equal(await ui.send(track,target),null)
  assert.equal(fake.saves(),1)
})
