import { reactive } from 'vue'
import { music, type Hit, type Job } from './music'
import { forgetFound } from './musicCache'

export const jobs = reactive(new Map<string, Job>())
export function key(row: Hit) {
  return JSON.stringify([row.source,row.ref,row.link,row.service,row.artist,row.title,row.time])
}
export function send(row: Hit,drive?:string) {
  if (!music || !row.ticket) return
  const id = key(row)
  const old = jobs.get(id)
  if (old && !['error','unknown'].includes(old.state)) return
  const ticket = old?.state === 'unknown' ? tickets.get(id) || row.ticket : row.ticket
  tickets.set(id,ticket)
  jobs.set(id,{ state:'queued',progress:0 })
  void update(id,ticket,old?.state === 'unknown' ? 'poll' : 'send',drive)
}
const tickets = new Map<string,string>()
async function update(id:string,ticket:string,op:'poll'|'send',drive?:string) {
  try {
    const job = await music!.action(op,'engine',ticket,drive)
    if(job.reason === 'expired') forgetFound()
    if(job.state === 'matching') job.state = 'downloading'
    if(job.state === 'done' && !job.imported) job.state = 'saved'
    jobs.set(id,job)
    if(['queued','uploading','downloading','analyzing','importing'].includes(job.state))
      window.setTimeout(()=>void update(id,ticket,'poll'),job.state==='downloading'||job.state==='uploading'?350:800)
  } catch {
    forgetFound()
    jobs.set(id,{ state:op==='send'?'error':'unknown',progress:0 })
  }
}
