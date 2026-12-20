'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {manifest,parse,collect}=require('../music-hls.cjs')
const base='https://media.vkuseraudio.net/track/index.m3u8?expires=1'
const text='#EXTM3U\n#EXTINF:2.50,\npart2.ts\n#EXTINF:3.0,\npart1.ts?q=1\n#EXT-X-ENDLIST'
test('playlist order, signed segments and duration are preserved',()=>{
  assert.equal(manifest(base),base)
  assert.equal(manifest('https://vk.ru.example.org/a.m3u8'),'')
  const {parts,seconds}=parse(text,base)
  assert.deepEqual(parts,['https://media.vkuseraudio.net/track/part2.ts','https://media.vkuseraudio.net/track/part1.ts?q=1'])
  assert.equal(seconds,5.5)
})
test('master playlist picks the highest-bandwidth audio rendition',()=>{
  assert.equal(parse('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=96\nlow.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=256\nhigh.m3u8',base).next,
    'https://media.vkuseraudio.net/track/high.m3u8')
})
test('blocked playlists never fetch media or keys',async()=>{
  for(const bad of [
    text.replace('part2.ts','http://127.0.0.1/a.ts'),
    text.replace('#EXTM3U','#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key"'),
    text.replace('#EXT-X-ENDLIST',''),
    text.replace('part1.ts','file:///part1.ts'),
    text.replace('2.50','150')
  ]){
    let calls=0
    await assert.rejects(collect(base,'0:06',()=>{},async()=>{calls++;return new Response(bad)}))
    assert.equal(calls,1)
  }
})
test('missing segment fails the whole transfer',async()=>{
  await assert.rejects(collect(base,'0:06',()=>{},async url=>url===base?new Response(text):new Response(null,{status:404})),/download/)
})

test('VK DASH accepts only a complete matching audio rendition from the service',()=>{
  const {dashSource}=require('../music-hls.cjs')
  const xml='<MPD type="static" mediaPresentationDuration="PT179.827S"><Period>'+
    '<Representation mimeType="audio/mp4" bandwidth="128000">'+
    '<SupplementalProperty schemeIdUri="urn:vk-video:dash:size-bytes" value="2916796"/>'+
    '<BaseURL>https://example.okcdn.ru/?a=2&amp;b=3</BaseURL></Representation></Period></MPD>'
  assert.equal(dashSource(xml,'3:00').url,'https://example.okcdn.ru/?a=2&b=3')
  assert.equal(dashSource(xml.replace('https://example.okcdn.ru/',''),'3:00','https://example.okcdn.ru/record?old=1').url,
    'https://example.okcdn.ru/record?a=2&b=3')
  assert.throws(()=>dashSource(xml,'2:46'),/incomplete/)
  assert.throws(()=>dashSource(xml.replace('example.okcdn.ru','localhost'),'3:00'),/host/)
  assert.throws(()=>dashSource(xml.replace('<Period>','<Period><ContentProtection/>'),'3:00'),/protected/)
})
