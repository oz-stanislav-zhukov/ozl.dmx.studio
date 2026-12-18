'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { randomBytes, createCipheriv, createDecipheriv } = require('node:crypto')
const { createPublisherKeyVault, createPublisherKeyControl, loadPublisherKey, validPublisherKey,
  registerPublisherKeyIpc, storageName, channels } = require('../ny27-publisher-key.cjs')
const { createNy27AdminVault, storageName: adminStorage } = require('../ny27-admin-vault.cjs')

function crypto() {
  const wrapping = randomBytes(32)
  return {
    isAsyncEncryptionAvailable: async () => true,
    async encryptStringAsync(raw) {
      const iv = randomBytes(12)
      const enc = createCipheriv('aes-256-gcm', wrapping, iv)
      const payload = Buffer.concat([enc.update(raw), enc.final()])
      return Buffer.concat([iv, enc.getAuthTag(), payload])
    },
    async decryptStringAsync(buf) {
      const dec = createDecipheriv('aes-256-gcm', wrapping, buf.subarray(0, 12))
      dec.setAuthTag(buf.subarray(12, 28))
      return { result: Buffer.concat([dec.update(buf.subarray(28)), dec.final()]).toString() }
    },
  }
}

async function fixture(t, initialOn = false) {
  const base = await fs.realpath(os.tmpdir())
  const root = await fs.mkdtemp(path.join(base,'ozl-publisher-vault-'))
  t.after(async () => {
    const full = await fs.realpath(root)
    assert.equal(path.dirname(full),base)
    assert.match(path.basename(full),/^ozl-publisher-vault-[a-z0-9]+$/i)
    await fs.rm(full,{recursive:true,force:true})
  })
  const sdk = crypto()
  const vault = createPublisherKeyVault(root,sdk)
  let enabled = initialOn, rejectPause = false
  const calls = []
  const reply = accepted => ({accepted,report:{enabled,configured:true,state:enabled ? 'active' : 'disabled'}})
  const runtime = {
    async get() { calls.push('get'); return reply(true) },
    async set(newState) {
      calls.push(newState ? 'enable' : 'disable')
      if (!newState && rejectPause) return reply(false)
      enabled = newState
      return reply(true)
    },
  }
  return { root,sdk,vault,runtime,calls, denyPause:()=>{rejectPause=true}, enabled:()=>enabled,
    publisher:createPublisherKeyControl(vault,runtime,'idle') }
}

const sample = () => randomBytes(32).toString('base64url')
test('accept exactly the R11/Go bearer alphabet and bounds, not private URL or whitespace', () => {
  assert(validPublisherKey(sample()))
  assert(validPublisherKey('A'.repeat(128)))
  for(const value of [null,'A'.repeat(42),'A'.repeat(129),sample()+'\n',sample()+'=',
    'Bearer '+sample(), 'https://fixture.invalid/?token='+sample()]) assert(!validPublisherKey(value))
})

test('separate protected file and launcher, not a reader for admin or external credentials', async t => {
  const f=await fixture(t)
  const admin=createNy27AdminVault(f.root,f.sdk)
  const different=await admin.prepare(sample())
  await different.commit(); await different.discard()
  assert(await fs.access(path.join(f.root,adminStorage)).then(()=>true,()=>false))
  assert.deepEqual(await loadPublisherKey(f.vault),{code:'idle'})
  const key=sample()
  assert.deepEqual(await f.publisher.save(key),{saved:true,available:true,code:'restart-required'})
  const disk=await fs.readFile(path.join(f.root,storageName))
  assert(!disk.includes(Buffer.from(key)))
  const config=await loadPublisherKey(f.vault)
  assert.equal(config.code,'saved')
  assert.equal(config.launch.NY27_NOW_PLAYING_TOKEN===key,true)
  assert(await admin.exists(), 'unrelated DPAPI file preserved')
  const override={NY27_NOW_PLAYING_TOKEN:sample()}
  assert.equal((await loadPublisherKey(f.vault,override)).launch===override,true)
  assert.deepEqual(await loadPublisherKey(f.vault,{NY27_NOW_PLAYING_TOKEN:'bad'}),{code:'invalid-key'})
  assert.deepEqual(await loadPublisherKey(null,override),{code:'idle'})
  assert.equal((await f.publisher.publishing()).report.state,'restart-required')
  assert.equal((await f.publisher.setPublishing(true)).accepted,false)
  assert(!f.calls.includes('enable'))
})

test('pause confirmation is required before save/clear; in-process old-key enabling is blocked', async t => {
  const f=await fixture(t,true)
  const key=sample()
  assert.equal((await f.publisher.save(key)).code,'restart-required')
  assert.deepEqual(f.calls,['get','disable'])
  assert.equal(f.enabled(),false)
  assert.equal((await f.publisher.setPublishing(true)).accepted,false)
  assert.equal((await f.publisher.clear()).code,'removed')
  assert.equal(await f.vault.exists(),false)
  assert.deepEqual(await f.publisher.publishing(),{accepted:true,report:{configured:false,enabled:false,state:'not-configured'}})
})

test('unconfirmed pause leaves existing protected credential unchanged', async t => {
  const f=await fixture(t,true)
  const original=sample()
  const staged=await f.vault.prepare(original)
  await staged.commit(); await staged.discard()
  f.denyPause()
  assert.equal((await f.publisher.save(sample())).code,'pause-unconfirmed')
  assert.equal((await f.publisher.clear()).code,'pause-unconfirmed')
  assert.equal((await f.vault.read())===original,true)
  assert.equal(f.enabled(),true)
})

test('enable queued before saving turns off; enable queued after saving is rejected', async t => {
  const f=await fixture(t)
  const before=f.publisher.setPublishing(true)
  const setting=f.publisher.save(sample())
  const after=f.publisher.setPublishing(true)
  assert.equal((await before).accepted,true)
  assert.equal((await setting).code,'restart-required')
  assert.equal((await after).accepted,false)
  assert.deepEqual(f.calls,['enable','get','disable'])
})

test('corrupt disk/unavailable DPAPI cannot boot or store the publisher credential', async t => {
  const f=await fixture(t)
  await fs.writeFile(path.join(f.root,storageName),'not a DPAPI publisher record')
  assert.deepEqual(await loadPublisherKey(f.vault),{code:'storage-error'})
  const unavailable=createPublisherKeyVault(f.root,{isAsyncEncryptionAvailable:async()=>false})
  assert.deepEqual(await loadPublisherKey(unavailable),{code:'storage-unavailable'})
  assert.equal((await createPublisherKeyControl(unavailable,f.runtime,'storage-unavailable').save(sample())).code,'storage-unavailable')
  assert.deepEqual(f.calls,[])
})

test('only the exact local Studio top frame can use a typed key IPC', async t => {
  const f=await fixture(t)
  const actions=new Map()
  const ipc={handle:(name,cb)=>actions.set(name,cb),removeHandler:name=>actions.delete(name)}
  const origin='http://127.0.0.1:39220'
  const contents={mainFrame:{url:origin+'/'}}
  const event={sender:contents,senderFrame:contents.mainFrame}
  let closing=false
  const dispose=registerPublisherKeyIpc(ipc,contents,origin,f.publisher,()=>closing)
  assert.throws(()=>actions.get(channels.save)({...event,sender:{}},sample()),/Unavailable/)
  assert.throws(()=>actions.get(channels.save)({...event,senderFrame:{url:origin+'/'}},sample()),/Unavailable/)
  assert.throws(()=>actions.get(channels.save)(event,{url:origin,key:sample()}),/Unavailable/)
  assert.throws(()=>actions.get(channels.clear)(event,'unexpected'),/Unavailable/)
  assert.deepEqual(await actions.get(channels.get)(event),{saved:false,available:true,code:'idle'})
  assert.equal(Object.keys(await actions.get(channels.save)(event,sample())).sort().join(','),'available,code,saved')
  closing=true
  assert.throws(()=>actions.get(channels.get)(event),/Unavailable/)
  dispose()
  assert.equal(actions.size,0)
})
