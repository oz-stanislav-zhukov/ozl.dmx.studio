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
// Only a local MPEG transport stream can enter the decoder. It never gets a
// provider URL, manifest, authorization header or network access.
function convert(data,expected) {
  if(data[0]!==0x47 || data[188]!==0x47) throw Error('format')
  const exe=ffmpegPath()
  return new Promise((resolve,reject)=>{
    const child=spawn(exe,['-hide_banner','-loglevel','error','-xerror','-nostdin','-protocol_whitelist','pipe',
      '-f','mpegts','-i','pipe:0','-map','0:a:0','-map_metadata','-1','-vn','-ac','2','-ar','44100',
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
module.exports={manifest,parse,collect,ffmpegPath}
