'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {transfers,direct}=require('../music-drop.cjs')
const audio=Buffer.from('ID3test audio')
const base=new URL('http://127.0.0.1:27880')
function fixture({lost=false,missing=false,imported=1}={}) {
  const posts=[]
  const record={playlist:'Events/Requests',sessionId:'wifi-drop',id:'abc',state:'analyzing',progress:.65}
  const drop=transfers({
    consoleURL:async()=>base,
    request:async(_,path)=>path==='drives'?[{name:'SD',kind:'sd',free:999999999}]:{jobs:[record]},
    session:{fromPartition(name){
      assert.equal(name,'console-27880')
      return {async fetch(url,options){
        const file=options.body.get('file')
        posts.push(url)
        assert.equal(new URL(url).searchParams.get('playlist'),'Events/Requests')
        assert.equal(await file.text(),audio.toString())
        const saved='Wi-Fi Drop/Requests/'+file.name
        record.track={id:'drop:/media/usb/'+saved}
        if(lost) throw Error('timeout')
        return Response.json({saved:[saved],imported})
      }}
    }},
    load:async(url,progress)=>{progress(1); return audio}
  })
  const row={source:'vk',title:'Levels',artist:'Avicii'}
  const ticket=drop.register(row,missing?'':'https://media.vk.ru/test.mp3',missing?async()=>null:undefined).ticket
  return {record,posts,async run(op='send'){
    await drop.action(op,ticket,'SD')
    await new Promise(r=>setImmediate(r))
    return drop.action('poll',ticket)
  }}
}
test('only direct files from the selected provider are considered',()=>{
  for(const s of ['http://vk.ru/a.mp3','https://vk.ru.evil.com/t.mp3','https://vk.ru/a.m3u8','https://127.0.0.1/a.mp3','https://vk.ru:9090/a.mp3'])
    assert.equal(direct(s,'vk'),'')
  assert.equal(direct('https://media.vk.ru/test.mp3','vk'),'https://media.vk.ru/test.mp3')
})
test('missing VK stream never opens a file or sends unrelated audio',async()=>{
  const f=fixture({missing:true})
  assert.equal((await f.run()).reason,'stream')
  assert.equal((await f.run()).reason,'stream')
  assert.equal(f.posts.length,0)
})
test('after a lost response the matching job is recovered without a second upload',async()=>{
  const f=fixture({lost:true})
  assert.equal((await f.run()).state,'analyzing')
  f.record.state='done'
  f.record.trackId=42
  assert.equal((await f.run('poll')).imported,true)
  assert.equal(f.posts.length,1)
})
test('saved without analysis is not reported as imported',async()=>{
  const f=fixture({imported:0})
  assert.equal((await f.run()).state,'saved')
})
test('a failed analyzer never creates a duplicate audio file',async()=>{
  const f=fixture()
  f.record.state='error'
  assert.equal((await f.run()).state,'error')
  assert.equal((await f.run()).reason,'analysisFailed')
  assert.equal(f.posts.length,1)
})
