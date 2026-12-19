import { reactive } from 'vue'
import { music, type Hit, type Job } from './music'

export const jobs = reactive(new Map<string, Job>())
export function key(row: Hit) {
  return JSON.stringify([row.source,row.ref,row.link,row.service,row.artist,row.title,row.time])
}
export function send(row: Hit) {
  if (!music || !row.ticket) return
  const id = key(row)
  const old = jobs.get(id)
  if (old && !['error','unknown'].includes(old.state)) return
  const ticket = old?.state === 'unknown' ? tickets.get(id) || row.ticket : row.ticket
  tickets.set(id,ticket)
  jobs.set(id,{ state:'queued',progress:0 })
  void update(id,ticket,old?.state === 'unknown' ? 'poll' : 'send')
}
const tickets = new Map<string,string>()
async function update(id:string,ticket:string,op:'poll'|'send') {
  try {
    const job = await music!.action(op,'engine',ticket)
    if(job.state === 'matching') job.state = 'downloading'
    if(job.state === 'done' && !job.imported) job.state = 'saved'
    jobs.set(id,job)
    if(['queued','downloading','analyzing','importing'].includes(job.state))
      window.setTimeout(()=>void update(id,ticket,'poll'),1200)
  } catch {
    jobs.set(id,{ state:op==='send'?'error':'unknown',progress:0 })
  }
}
