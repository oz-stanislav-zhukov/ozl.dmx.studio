'use strict'
const { spawn } = require('node:child_process')
const { existsSync } = require('node:fs')
const path = require('node:path')
const limit=128*1024*1024

function mediaURL(raw,base) {
  const url=new URL(raw,base)
  if(url.protocol!=='https:' || url.username || url.password || url.port ||
    !/(^|\.)(vk\.ru|vk\.com|vkuseraudio\.net|vkuseraudio\.com|userapi\.com|vk-cdn\.net|vkuseraudio\.ru)$/i.test(url.hostname))
    throw Error('host')
  return url.href
}
function manifest(raw) {
  try {
    const url=mediaURL(raw)
    return /\.m3u8$/i.test(new URL(url).pathname)?url:''
  } catch {return ''}
}
function parse(text,base) {
  const lines=text.replace(/^\uFEFF/,'').split(/\r?\n/).map(s=>s.trim()).filter(Boolean)
  if(lines[0]!=='#EXTM3U' || lines.length>6000) throw Error('playlist')
  if(lines.some(s=>/^#EXT-X-(KEY|SESSION-KEY):/.test(s) && s!=='#EXT-X-KEY:METHOD=NONE')) throw Error('protected')
  if(lines.some(s=>/^#EXT-X-(MAP|BYTERANGE|GAP|PART|SKIP)(:|$)/.test(s))) throw Error('playlist')
  const variants=[]
  const parts=[]
  let seconds=0
  for(let i=1;i<lines.length;i++){
    const line=lines[i]
    if(line.startsWith('#')) continue
    const prev=lines[i-1]
    const url=mediaURL(line,base)
    if(prev.startsWith('#EXT-X-STREAM-INF:')){
      if(!prev.includes('RESOLUTION=')) variants.push({url,rate:Number(prev.match(/\bBANDWIDTH=(\d+)/)?.[1]||0)})
      continue
    }
    const duration=Number(prev.match(/^#EXTINF:([\d.]+)/)?.[1])
    if(!(duration>0 && duration<600)) throw Error('duration')
    parts.push(url)
    seconds+=duration
  }
  if(!parts.length && variants.length) return {next:variants.sort((a,b)=>b.rate-a.rate)[0].url}
  if(!parts.length || parts.length>1500 || !lines.includes('#EXT-X-ENDLIST')) throw Error('incomplete')
  return {parts,seconds}
}
async function read(url,budget,signal,fetcher) {
  const res=await fetcher(mediaURL(url),{redirect:'error',signal})
  if(!res.ok || !res.body || Number(res.headers.get('content-length'))>budget.left) throw Error('download')
  const chunks=[]
  for await(const chunk of res.body){
    budget.left-=chunk.length
    if(budget.left<0) throw Error('size')
    chunks.push(chunk)
  }
  if(!chunks.length) throw Error('empty')
  return Buffer.concat(chunks)
}
function ffmpegPath(platform=process.platform,resources=process.resourcesPath) {
  if(platform==='darwin' && resources) {
    const bundled=path.join(resources,'ffmpeg','ffmpeg')
    if(!existsSync(bundled)) throw Error('ffmpeg')
    return bundled
  }
  const exe=process.platform==='win32'?'ffmpeg.exe':'ffmpeg'
  const dirs=[...(process.env.PATH||'').split(path.delimiter),'/opt/homebrew/bin','/usr/local/bin']
  const file=dirs.filter(d=>path.isAbsolute(d)).map(d=>path.join(d,exe)).find(p=>existsSync(p))
  if(!file) throw Error('ffmpeg')
  return file
}
// Only local transport stream or MP4 bytes can enter the decoder. It never gets a
// provider URL, manifest, authorization header or network access.
function convert(data,expected,container='mpegts') {
  if(container==='mpegts' && (data[0]!==0x47 || data[188]!==0x47)) throw Error('format')
  const exe=ffmpegPath()
  return new Promise((resolve,reject)=>{
    const child=spawn(exe,['-hide_banner','-loglevel','error','-xerror','-nostdin','-protocol_whitelist','pipe',
      '-f',container,'-i','pipe:0','-map','0:a:0','-map_metadata','-1','-vn','-ac','2','-ar','44100',
      '-c:a','libmp3lame','-b:a','320k','-id3v2_version','0','-write_xing','0','-f','mp3','pipe:1'],
      {windowsHide:true,timeout:90000,stdio:['pipe','pipe','ignore']})
    const chunks=[]
    let size=0
    child.stdout.on('data',b=>{
      size+=b.length
      if(size>limit) child.kill()
      else chunks.push(b)
    })
    child.stdin.on('error',()=>child.kill())
    child.on('error',reject)
    child.once('close',code=>{
      if(code!==0 || !size || size>limit || Math.abs(size/40000-expected)>Math.max(2,expected*.01))
        return reject(Error('incomplete'))
      resolve(Buffer.concat(chunks))
    })
    child.stdin.end(data)
  })
}
async function collect(url,time,progress,fetcher=fetch) {
  const abort=new AbortController()
  const timer=setTimeout(()=>abort.abort(),120000)
  try {
    let playlist
    for(let level=0;level<3;level++){
      const buf=await read(url,{left:512*1024},abort.signal,fetcher)
      playlist=parse(buf.toString('utf8'),url)
      if(!playlist.next) break
      url=playlist.next
    }
    const {parts,seconds}=playlist
    if(!parts || seconds*40000>limit) throw Error('size')
    const expected=/^\d+:\d\d$/.test(time)?time.split(':').reduce((a,b)=>a*60+Number(b),0):0
    if(expected && Math.abs(expected-seconds)>Math.max(2,expected*.01)) throw Error('incomplete')
    const budget={left:limit}
    const chunks=[]
    let next=0,done=0
    async function worker(){
      while(next<parts.length){
        const index=next++
        chunks[index]=await read(parts[index],budget,abort.signal,fetcher)
        progress(.95*(++done)/parts.length)
      }
    }
    await Promise.all([worker(),worker(),worker()])
    const output=await convert(Buffer.concat(chunks),seconds)
    progress(1)
    return output
  } finally { clearTimeout(timer);abort.abort() }
}
function cdn(raw) {
  const u=new URL(raw)
  if(u.protocol!=='https:' || u.port || u.username || u.password || !u.hostname.endsWith('.okcdn.ru'))
    throw Error('host')
  return u.href
}

// Only the static, single-period VK audio profile with a complete BaseURL.
// Reject encrypted, segmented-template and external XML constructs.
function dashSource(xml,time,base) {
  if(/ContentProtection|pssh|default_KID|<!DOCTYPE|<!ENTITY/i.test(xml)) throw Error('protected')
  if(!/<MPD\b[^>]*type="static"/.test(xml) || (xml.match(/<Period\b/g)||[]).length!==1 ||
    /<Segment(?:Template|List)\b/.test(xml)) throw Error('playlist')
  const seconds=Number(xml.match(/mediaPresentationDuration="PT([\d.]+)S"/)?.[1])
  const expected=/^\d+:[0-5]\d$/.test(time)?time.split(':').reduce((a,b)=>60*a+Number(b),0):0
  if(!expected || !seconds || Math.abs(seconds-expected)>1 || seconds*40000>limit) throw Error('incomplete')
  const tracks=[]
  for(const [,attrs,body] of xml.matchAll(/<Representation\b([^>]*)>([\s\S]*?)<\/Representation>/g)) {
    if(!/mimeType="audio\/mp4"/.test(attrs)) continue
    const raw=body.match(/<BaseURL>([^<]+)<\/BaseURL>/)?.[1]
    const size=Number(body.match(/schemeIdUri="urn:vk-video:dash:size-bytes"\s+value="(\d+)"/)?.[1])
    if(!raw || !size || size>limit) continue
    const url=cdn(new URL(raw.trim().replace(/&amp;/g,'&'),base).href)
    tracks.push({url,size,seconds,rate:Number(attrs.match(/bandwidth="(\d+)"/)?.[1]||0)})
  }
  if(!tracks.length) throw Error('playlist')
  return tracks.sort((a,b)=>b.rate-a.rate)[0]
}
async function dash(raw,time,progress,fetcher=fetch) {
  const signal=AbortSignal.timeout(90000)
  async function get(url,max,report) {
    const res=await fetcher(cdn(url),{signal,redirect:'error'})
    if(!res.ok || !res.body) throw Error('download')
    let size=0
    const parts=[]
    for await(const chunk of res.body){
      size+=chunk.length
      if(size>max) throw Error('size')
      parts.push(chunk)
      if(report) progress(.9*size/max)
    }
    return Buffer.concat(parts)
  }
  const xml=await get(raw,256*1024,false)
  const track=dashSource(xml.toString('utf8'),time,raw)
  const data=await get(track.url,track.size,true)
  if(data.length!==track.size || data.toString('ascii',4,8)!=='ftyp') throw Error('incomplete')
  const header=data.subarray(0,Math.max(0,data.indexOf('mdat')))
  if(['pssh','tenc','sinf','enca'].some(tag=>header.includes(tag))) throw Error('protected')
  const result=await convert(data,track.seconds,'mov')
  progress(1)
  return result
}
// Count actual audio samples while keeping the original MP3 untouched.
async function verifyMP3(data,time) {
  const expected=/^\d+:[0-5]\d$/.test(time)?time.split(':').reduce((a,b)=>60*a+Number(b),0):0
  if(!expected) throw Error('incomplete')
  const exe=ffmpegPath()
  await new Promise((resolve,reject)=>{
    const child=spawn(exe,['-nostdin','-loglevel','error','-protocol_whitelist','pipe','-f','mp3','-i','pipe:0',
      '-map','0:a:0','-ac','1','-ar','8000','-f','s16le','pipe:1'],
      {windowsHide:true,timeout:60000,stdio:['pipe','pipe','ignore']})
    let count=0
    child.stdout.on('data',chunk=>{
      count+=chunk.length
      if(count>16000*(expected+1)) child.kill()
    })
    child.stdin.on('error',()=>child.kill())
    child.once('error',reject)
    child.once('close',code=>{
      if(code!==0 || Math.abs(count/16000-expected)>1) reject(Error('incomplete'))
      else resolve()
    })
    child.stdin.end(data)
  })
}
module.exports={manifest,parse,collect,ffmpegPath,dash,dashSource,verifyMP3}
