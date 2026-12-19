'use strict'
const { randomUUID } = require('node:crypto')
const { open } = require('node:fs/promises')
const { extname } = require('node:path')
const {manifest,collect}=require('./music-hls.cjs')
const maxSize=128*1024*1024
const playlist='NY27 Requests'

function direct(raw,source) {
  try {
    const u=new URL(raw)
    const hosts=source==='vk'?['vk.ru','vk.com','vkuseraudio.net','vkuseraudio.com','userapi.com','vk-cdn.net','vkuseraudio.ru']:['tidal.com']
    return u.protocol==='https:' && !u.username && !u.password && !u.port &&
      hosts.some(h=>u.hostname===h || u.hostname.endsWith('.'+h)) &&
      /\.(mp3|flac|wav)$/i.test(u.pathname) ? u.href : ''
  } catch { return '' }
}
function format(buf) {
  const magic=buf.toString('ascii',0,4)
  if(magic==='fLaC') return '.flac'
  if(magic==='RIFF' && buf.toString('ascii',8,12)==='WAVE') return '.wav'
  if(magic.startsWith('ID3') || (buf[0]===255 && (buf[1]&224)===224)) return '.mp3'
  throw Error('format')
}
async function download(url,progress) {
  const res=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(90000)})
  if(!res.ok) throw Error('download')
  const total=Number(res.headers.get('content-length'))
  if(total>maxSize) throw Error('size')
  const chunks=[]
  let size=0
  for await (const chunk of res.body) {
    size+=chunk.length
    if(size>maxSize) throw Error('size')
    chunks.push(chunk)
    progress(total>0?Math.min(1,size/total):0)
  }
  return Buffer.concat(chunks)
}
async function chooseFile(parent,row) {
  const {dialog}=require('electron')
  const result=await dialog.showOpenDialog(parent,{title:row.artist+' — '+row.title,
    filters:[{name:'Audio',extensions:['mp3','flac','wav']}],properties:['openFile']})
  if(result.canceled || !result.filePaths.length) return
  const path=result.filePaths[0]
  if(!/^\.(mp3|flac|wav)$/i.test(extname(path))) throw Error('format')
  const file=await open(path,'r')
  try {
    const stat=await file.stat()
    if(!stat.isFile() || stat.size>maxSize) throw Error('size')
    return await file.readFile()
  } finally { await file.close() }
}

function transfers({session,consoleURL,request,parent,pick=chooseFile,load=download}) {
  const entries=new Map()
  function register(row,url,resolve) {
    const ticket=randomUUID()
    const vk=row.source==='vk'
    const link=direct(url,row.source) || (vk && manifest(url))
    const lookup=vk && row.link && resolve
    entries.set(ticket,{row,link,lookup})
    if(entries.size>500) for(const [id,e] of entries) {
      if(entries.size<=500) break
      if(!e.busy && (!e.saved || ['done','saved','error'].includes(e.status?.state)) && !e.posting) entries.delete(id)
    }
    return {...row,ticket,fileRequired:!link && !lookup}
  }
  async function drives(base) {
    const list=await request(base,'drives',AbortSignal.timeout(5000))
    return list.filter(d=>d.name && d.kind!=='internal' && d.free>256*1024*1024)
  }
  async function inspect(e) {
    const base=await consoleURL()
    if(base.origin!==e.origin) throw Error('target')
    const result=await request(base,'jobs',AbortSignal.timeout(8000))
    const jobs=Array.isArray(result)?result:result.jobs
    const hit=jobs.find(j=>j.sessionId==='wifi-drop' && j.playlist===playlist &&
      j.track?.id?.endsWith('/'+e.saved) && (!e.job || e.job===j.id))
    if(!hit) return {state:'unknown',progress:0}
    e.job=hit.id
    return {state:hit.state,progress:Math.max(0,Math.min(1,Number(hit.progress)||0)),imported:hit.trackId>0}
  }
  async function upload(e,drive) {
    const base=await consoleURL()
    const target=(await drives(base)).find(d=>d.name===drive)
    if(!target) throw Error('drive')
    e.origin=base.origin
    let data
    if(e.link || e.lookup) {
      e.status={state:'downloading',progress:0}
      try {
        if(!e.link){
          const raw=await e.lookup(e.row.link)
          e.link=direct(raw,'vk') || manifest(raw)
        }
        if(!e.link) throw Error('file')
        const progress=p=>{e.status.progress=p}
        data=manifest(e.link) && e.row.source==='vk'
          ?await collect(e.link,e.row.time,progress)
          :await load(e.link,progress)
        format(data)
      } catch(err) {
        if(['ffmpeg','protected','file','format','incomplete','playlist','host','size'].includes(err.message)){
          e.link=''
          e.lookup=null
          throw Error(err.message)
        }
        if(e.lookup) e.link=''
        throw Error('download')
      }
    } else {
      e.status={state:'choosing',progress:0}
      data=await pick(parent,e.row)
      if(!data) return {state:'cancelled',progress:0}
    }
    if(data.length+256*1024*1024>=target.free) throw Error('size')
    const ext=format(data)
    const name=(e.row.artist+' - '+e.row.title).replace(/[\\/:*?"<>|\x00-\x1f]/g,'_').replace(/^[. ]+/,'').slice(0,40)
    const file=name+' '+randomUUID().slice(0,12)+ext
    const form=new FormData()
    form.append('file',new Blob([data]),file)
    const current=await consoleURL()
    if(current.origin!==base.origin || !(await drives(base)).some(d=>d.name===target.name && d.path===target.path && d.total===target.total)) throw Error('target')
    e.status={state:'uploading',progress:0}
    e.posting=true
    e.saved='Wi-Fi Drop/'+playlist+'/'+file
    const url=base.origin+'/api/drop?'+new URLSearchParams({drive,playlist})
    const response=await session.fromPartition('console-'+base.port).fetch(url,{
      method:'POST',body:form,credentials:'include',redirect:'error',signal:AbortSignal.timeout(180000)})
    const json=await response.json()
    if(!response.ok || json.saved?.length!==1) {
      if((Array.isArray(json.saved) && !json.saved.length) || [400,401,403,413,507].includes(response.status)) {
        e.saved=null
        e.posting=false
      }
      throw Error('upload')
    }
    if(json.saved[0]!==e.saved) throw Error('unknown')
    e.posting=false
    if(json.imported!==1) return {state:'saved',progress:1}
    return inspect(e)
  }
  async function action(op,ticket,drive) {
    if(op==='drives') {
      try { return (await drives(await consoleURL())).map(d=>d.name) }
      catch { return [] }
    }
    const e=entries.get(ticket)
    if(!e) return {state:'error',reason:'expired',progress:0}
    if(e.busy) return e.status
    if(op==='poll' && (!e.saved || ['done','saved','error'].includes(e.status?.state))) return e.status
    if(op==='send' && e.saved && e.status?.state==='error') {
      // An analysis failure left the original on disk. Retry the status
      // check only, never blindly upload another copy.
      e.status=await inspect(e).catch(()=>({state:'unknown',progress:0}))
      if(e.status.state==='error') e.status.reason='analysisFailed'
      return e.status
    }
    if(op==='send' && !e.saved) {
      e.saved=null
      e.job=null
      e.posting=false
      e.status={state:'queued',progress:0}
      e.busy=true
      upload(e,drive).then(status=>{e.status=status}).catch(err=>{
        e.status={state:e.saved?'unknown':'error',reason:err.message,progress:0}
      }).finally(()=>{e.busy=false})
      return e.status
    }
    try { e.status=await inspect(e) }
    catch { e.status={state:'unknown',progress:0} }
    return e.status
  }
  return {register,action,has:id=>entries.has(id),clear(source){
    for(const [k,e] of entries) if(e.row.source===source && !e.busy && !e.saved) entries.delete(k)
  }}
}
module.exports={transfers,direct,format}
