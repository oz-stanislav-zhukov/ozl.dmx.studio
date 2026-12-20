'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const {catalog,rank,readRows,matchingRows} = require('../music-catalog.cjs')
const {runInNewContext} = require('node:vm')

test('VK keeps recording IDs and durations distinct and ignores a shared album URL', () => {
  const row = (id, time, download) => ({
    innerText: 'Levels\nAvicii\n' + time,
    getClientRects: () => [1],
    closest: selector => selector === '[data-audio-id]' && id
      ? {getAttribute: () => id}
      : null,
    getAttribute: () => null,
    querySelector(selector) {
      if (selector === 'a[download]') return download ? {href:download} : null
      if (selector.startsWith('.audio_row__title_inner')) return {textContent:'Levels'}
      if (selector.startsWith('.audio_row__performers')) return {textContent:'Avicii'}
      if (selector.includes('/audio')) return {href:'https://vk.ru/audio123_999'}
      return null
    }
  })
  const rows = [
    row('-12_41','2:46'),
    row('-12_42','3:00','https://example.test/official.mp3'),
    row(null,'2:44','https://example.test/download.m3u8'),
    row('-12_43','2:45')
  ]
  const doc = {querySelectorAll: () => rows, querySelector: () => null}
  const {hits} = runInNewContext('(' + readRows.toString() + ')("vk")', {
    document:doc,
    location:{hostname:'vk.ru'}
  })
  assert.equal(JSON.stringify(Array.from(hits, h => [h.id,h.time,h.file])), JSON.stringify([
    ['-12_41','2:46',null],['-12_42','3:00','https://example.test/official.mp3'],[null,'2:44','https://example.test/download.m3u8'],['-12_43','2:45',null]
  ]))
  const retained = matchingRows([...hits, {title:'Levels of Noise', artist:'Another Artist'}], 'Avicii Levels')
  assert.deepEqual(retained.map(h => h.time), ['2:46','3:00','2:44','2:45'])
  assert.deepEqual(matchingRows(retained, 'Different Search'), [])
})

test('exact matches first, keep versions and sources',()=>{
  const row={artist:'Артист',title:'Песня',source:'vk',time:'2:20'}
  const hits=rank([{...row,title:'Песня (remix)'},row,row,{...row,source:'tidal'}],'артист песня')
  assert.deepEqual(hits.map(h=>h.title),['Песня','Песня','Песня (remix)'])
})

function fixture() {
  const t={id:'track',title:'Levels',artist:'Avicii',durationMs:200000}
  const job={id:'one',sessionId:'owner',track:t,state:'downloading',progress:.2}
  const posts=[]
  const api=catalog({
    getBridgeInfo: async()=>({consoleURL:'http://127.0.0.1:27880'}),
    session:{fromPartition(name){
      assert.equal(name,'console-27880')
      return {async fetch(url,options) {
        const path=new URL(url).pathname
        const data={
          '/api/sessions':[{id:'owner',ready:true,provider:'deezer'},{id:'guest',guest:true,ready:true}],
          '/api/sessions/owner/playlists':[{id:'collection'}],
          '/api/sessions/owner/tracks':[t,{...t,id:'preview',previewOnly:true}],
          '/api/jobs':{jobs:[job]},
        }
        if(options.method==='POST'){
          assert.equal(path,'/api/jobs')
          posts.push(JSON.parse(options.body))
          return Response.json(job)
        }
        return Response.json(data[path])
      }}
    }}
  })
  return {api,posts,job}
}
test('only a listed owner track can be queued and progress belongs to that exact job',async()=>{
  const {api,posts,job}=fixture()
  const result=await api.action('search','engine','Avicii Levels')
  assert.equal(result.rows.length,1)
  assert.equal(result.rows[0].time,'3:20')
  const {ticket}=result.rows[0]
  await api.action('send','engine','made-up')
  assert.equal(posts.length,0)
  const send=()=>api.action('send','engine',ticket)
  const poll=()=>api.action('poll','engine',ticket)
  await Promise.all([send(),send()])
  assert.deepEqual(posts,[{sessionId:'owner',trackId:'track'}])
  job.state='analyzing'
  assert.equal((await poll()).state,'analyzing')
  job.id='other'
  assert.equal((await poll()).state,'unknown')
  Object.assign(job,{id:'one',state:'done',progress:1})
  assert.equal((await poll()).imported,false)
})
test('retry after a confirmed failure, positive import id is required for success',async()=>{
  const {api,posts,job}=fixture()
  const {rows}=await api.action('search','engine','Levels')
  const act=op=>api.action(op,'engine',rows[0].ticket)
  await act('send')
  job.state='error'
  assert.equal((await act('poll')).state,'error')
  Object.assign(job,{id:'two',state:'done',trackId:38})
  assert.equal((await act('send')).imported,true)
  assert.equal(posts.length,2)
})
