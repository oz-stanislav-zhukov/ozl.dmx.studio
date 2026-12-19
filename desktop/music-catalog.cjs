'use strict'
const { randomUUID } = require('node:crypto')
const { validConsole } = require('./policy.cjs')

// The query is not sent until the service itself shows an authenticated account.
function signedIn(provider) {
  if (/^(login|id)\./.test(location.hostname)) return false
  return provider==='vk'
    ? Number(window.vk?.id)>0 || !!document.querySelector('#top_profile_link, #l_pr, [data-testid="top_profile_button"], .TopNavBtn__profileImg')
    : !!document.querySelector('[data-test="profile-button"], [data-test="user-profile"], [data-test="user-menu"], a[href="/settings/account"]')
}
// Never return media URLs or provider session data over IPC.
function readRows(provider,selected,play) {
  const vk = provider === 'vk'
  const rows = document.querySelectorAll(vk
    ? '.audio_row, [data-full-id][data-audio], [class*="AudioRow_root"], [data-testid="audio_row"]'
    : '[data-test="track-row"], [data-test="track-list-row"], [class*="trackRow_"], [role="row"]')
  const hits = []
  const elements = []
  function identity(row) {
    const nodes=[row,row.closest('[data-full-id],[data-audio]'),row.querySelector('[data-full-id],[data-audio]')]
    for(const node of nodes){
      if(!node) continue
      const id=node.getAttribute('data-full-id') || node.className?.match?.(/\b_audio_row_(-?\d+_\d+)/)?.[1]
      if(id && /^-?\d+_\d+$/.test(id)) return id
      try{
        const item=JSON.parse(node.getAttribute('data-audio'))
        if(Array.isArray(item) && /^-?\d+_\d+$/.test(item[1]+'_'+item[0])) return item[1]+'_'+item[0]
      } catch {}
    }
    return row.querySelector('a[href*="/audio"]')?.href.match(/\/audio(-?\d+_\d+)(?:[/?#]|$)/)?.[1]
  }
  for (const row of rows) {
    if (!row.getClientRects().length) continue
    const label = sel => row.querySelector(sel)?.textContent.trim().slice(0,240)
    const title = label(vk ? '.audio_row__title_inner,.audio_row__title,[class*="AudioRow__title"],[class*="AudioRow_title"]'
      : '[data-test="track-title"],a[href*="/track/"]')
    const artist = label(vk ? '.audio_row__performers,.audio_row__artist,[class*="AudioRow__artist"],[class*="AudioRow_artist"]'
      : '[data-test="track-artists"],a[href*="/artist/"]')
    if (!title || !artist) continue
    const time = row.innerText.match(/\d{1,3}:\d{2}(?!\d)/)?.[0] || ''
    const version = vk && label('.audio_row__title .audio_row__subtitle,.audio_row__version')
    let id = vk ? identity(row) : row.querySelector('a[href*="/track/"]')?.href.match(/\/track\/(\d+)/)?.[1]
    let file=row.querySelector('a[download]')?.href
    if(vk && !file) {
      try {
        const item=JSON.parse(row.getAttribute('data-audio'))
        if(Array.isArray(item)) {
          id ||= item[1]+'_'+item[0]
          if(item[1]+'_'+item[0]===id) file=item[2]
        }
      } catch { /* metadata-only result */ }
    }
    elements.push(row)
    hits.push({file,title:version && !title.includes(version) ? title+' '+version : title, artist, time, id})
    if (hits.length >= 40) break
  }
  // Some VK layouts use generated classes. Walk up from a duration only
  // as far as one visible title/artist pair, never a whole results panel.
  if (!hits.length) {
    for (const el of document.querySelectorAll('span,div,time')) {
      if (el.childElementCount || !/^\d{1,3}:\d{2}$/.test(el.textContent.trim()) || !el.getClientRects().length) continue
      let row=el.parentElement
      for(let n=0;row && n<6;n++,row=row.parentElement) {
        const lines=row.innerText.split('\n').map(v=>v.trim()).filter(v=>v && !/^\d+$/.test(v))
        if (lines.length<3) continue
        if (lines.length===3 && lines[2]===el.textContent.trim()) {
          elements.push(row)
          hits.push({title:lines[0].slice(0,240),artist:lines[1].slice(0,240),time:lines[2],
            id:vk?identity(row):undefined})
        }
        break
      }
      if (hits.length>=40) break
    }
  }
  if(selected){
    const matches=hits.map((hit,i)=>({hit,row:elements[i]})).filter(({hit})=>
      selected.link ? hit.id===selected.link : selected.time && hit.time===selected.time &&
        hit.artist===selected.artist && hit.title===selected.title)
    if(!matches.length) return null
    if(matches.length!==1) return {error:'ambiguous'}
    const {row,hit}=matches[0]
    return play(row,hit)
  }
  return {hits, login: !!document.querySelector('input[type=password],input[type=tel],#index_login,.VkIdForm') ||
    /^(login|id)\./.test(location.hostname)}
}

// Let VK start the selected record in a muted, isolated view. Only use
// ordinary media URLs reported for this exact record, never a similar title.
async function selectedMedia(row,hit) {
  const player=window.getAudioPlayer?.()
  const clean=v=>String(v||'').trim().replace(/\s+/g,' ').toLowerCase()
  const text=value=>{
    const el=document.createElement('textarea')
    el.innerHTML=String(value||'').replace(/</g,'&lt;')
    return clean(el.value)
  }
  const expected=hit.time?hit.time.split(':').reduce((a,b)=>a*60+Number(b),0):0
  const matches=(title,artist,duration)=>expected && Math.abs(Number(duration)-expected)<1 &&
    text(title)===clean(hit.title) && text(artist)===clean(hit.artist)
  const media=s=>typeof s==='string' && /^https:.*\.(?:m3u8|mp3|flac|wav)(?:\?|$)/i.test(s)
  if(media(hit.file)) return hit.file
  const root=row.closest('.audio_row,[data-full-id],[data-audio],[role="listitem"]')||row
  let button
  for(let n=0,el=root;n<4 && el;n++,el=el.parentElement) {
    if((el.innerText.match(/\d{1,3}:\d{2}/g)||[]).length>1) break
    button=el.querySelector('._audio_row__play_btn,.audio_row__play_btn,button[aria-label*="Воспроизвести"],[aria-label*="Играть"],[aria-label*="Play"],[data-testid*="play"],[class*="playButton"]')
    if(button) break
  }
  performance.clearResourceTimings()
  const target=button||root
  target.click()
  for(let step=0;step<36;step++) {
    await new Promise(r=>setTimeout(r,200))
    const item=player?.getCurrentAudio?.()
    const audio=[...document.querySelectorAll('audio')].find(a=>!a.paused)
    const meta=navigator.mediaSession?.metadata
    if(Array.isArray(item)) {
      if(hit.id ? item[1]+'_'+item[0]!==hit.id : !matches(item[3],item[4],item[5])) {
        if(step>=15) return {error:'ambiguous'}
        continue
      }
      if(media(item[2])) return item[2]
    } else if(!matches(meta?.title,meta?.artist,audio?.duration || document.querySelector('video')?.duration)) continue
    if(media(audio?.currentSrc)) return audio.currentSrc
    if(step<4) continue
    const urls=[...new Set(performance.getEntriesByType('resource').map(r=>r.name).filter(media))]
    if(urls.length===1) return urls[0]
  }
  return {error:'stream'}
}

const norm = v => String(v).toLowerCase().replace(/ё/g,'е').replace(/[^\p{L}\p{N}]+/gu,' ').trim()
function rank(rows,q) {
  const words = norm(q).split(' ').filter(Boolean)
  const seen = new Set()
  return rows.flatMap(row => {
    const label = norm(row.artist+' '+row.title)
    const key = [row.source,row.service,label,row.time,row.link||row.payload?.trackId].join('|')
    const score = words.filter(w => label.includes(w)).length
    if (!score || seen.has(key)) return []
    seen.add(key)
    return [{...row,score:score+(label===norm(q)?2:0)}]
  }).sort((a,b)=>b.score-a.score).slice(0,40)
}
function catalog({parent,session,WebContentsView,profile,allowed,destination,getBridgeInfo,openLink}) {
  const drops = require('./music-drop.cjs').transfers({session,parent,consoleURL,request})
  const current = new Map(), tickets = new Map(), pending = new Map()
  function stop(id) {
    current.get(id)?.abort()
    current.delete(id)
  }
  async function web(id,q,signal,selected) {
    const view = new WebContentsView({webPreferences:{session:profile(id),backgroundThrottling:false,sandbox:true,contextIsolation:true,nodeIntegration:false}})
    view.setBounds({x:0,y:0,width:1120,height:780})
    const wc = view.webContents
    wc.setWindowOpenHandler(()=>({action:'deny'}))
    wc.setAudioMuted(true)
    const dispose = () => { if (!wc.isDestroyed()) wc.close({waitForBeforeUnload:false}) }
    signal.addEventListener('abort',dispose,{once:true})
    let status = 0
    wc.on('did-navigate',(_,url,code)=>{status=code})
    try {
      await wc.loadURL(id==='vk'?'https://vk.ru/music':'https://tidal.com/')
      if(status>=400) return {error:'login'}
      let ok=false
      for(let i=0;i<10 && !signal.aborted;i++) {
        if(!allowed(id,wc.getURL())) break
        ok=await wc.executeJavaScript('('+signedIn.toString()+')("'+id+'")')
        if(ok) break
        await new Promise(r=>setTimeout(r,200))
      }
      if(!ok) return {error:'login'}
      if(!q) return {ready:true}
      await wc.loadURL(destination(id,q))
      if (status >= 400) return {error:'HTTP '+status}
      for (let i=0;i<24;i++) {
        if (signal.aborted || !allowed(id,wc.getURL())) break
        if(selected){
          const result=await wc.executeJavaScript('('+readRows.toString()+')("vk",'+JSON.stringify(selected)+',('+selectedMedia.toString()+'))',true)
          if(result!==null) return result
          await new Promise(r=>setTimeout(r,350))
          continue
        }
        const {hits,login} = await wc.executeJavaScript('('+readRows.toString()+')("'+id+'")')
        if (hits.length) {
          const rows = hits.filter(h=>typeof h.artist==='string' && typeof h.title==='string').map(h=>drops.register({
            title:h.title.slice(0,240),artist:h.artist.slice(0,240),time:String(h.time).slice(0,7),source:id,
            link:typeof h.id==='string' && (id==='vk'?/^-?\d+_\d+$/:/^\d+$/).test(h.id) ? h.id : ''
          },h.file,record=>web('vk',q,AbortSignal.timeout(25000),record)))
          return {rows:rank(rows,q)}
        }
        if (login) return {error:'login'}
        await new Promise(r=>setTimeout(r,350))
      }
      return {error:selected?'stream':'empty'}
    } finally { dispose() }
  }
  async function consoleURL() {
    const url = (await getBridgeInfo()).consoleURL
    if (!validConsole(url,url)) throw Error('console')
    return new URL(url)
  }
  async function request(base,path,signal,body) {
    const s = session.fromPartition('console-'+base.port)
    const res = await s.fetch(base.origin+'/api/'+path,{redirect:'error',credentials:'include',cache:'no-store',signal,
      ...(body ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)} : {})})
    if (!res.ok) throw Error(res.status===401?'login':'HTTP '+res.status)
    return res.json()
  }
  async function deck(q,signal) {
    const base = await consoleURL()
    const sessions = await request(base,'sessions',signal)
    const active = sessions.filter(s=>s.ready && !s.guest && /^[\w-]+$/.test(s.id))
    if (!active.length) return {error:'login'}
    const rows = []
    let partial=false
    const words=norm(q).split(' ').filter(Boolean)
    const lists = []
    for (const s of active) {
      try {
        const items = await request(base,'sessions/'+s.id+'/playlists',signal)
        items.forEach((item,index)=>lists.push({s,item,index}))
      } catch { partial=true }
    }
    lists.sort((a,b)=>a.index-b.index)
    // Round-robin across connected services, limit work on the ARM player.
    for (const {s,item} of lists.slice(0,16)) {
      if (signal.aborted) { partial=true; break }
      try {
        const tracks = await request(base,'sessions/'+s.id+'/tracks?playlist='+encodeURIComponent(item.id),signal)
        for (const t of tracks) {
          if (!t.id || !t.title || t.previewOnly) continue
          const text=norm(t.artist+' '+t.title)
          if(!words.every(w=>text.includes(w))) continue
          const sec = Math.round(t.durationMs/1000)
          const row = {source:'engine', title:t.title,artist:t.artist||'',service:s.provider,
            time:sec>0?Math.floor(sec/60)+':'+String(sec%60).padStart(2,'0'):'',
            payload:{sessionId:s.id,trackId:t.id}}
          rows.push(row)
        }
      } catch { partial=true }
    }
    const results = rank(rows,q).map(({payload,...row})=>{
      const ticket = randomUUID()
      tickets.set(ticket,{base,payload})
      return {...row,ticket,ref:payload.sessionId+'|'+payload.trackId}
    })
    if (tickets.size>400) for (const [id,t] of tickets) {
      if (tickets.size<=400) break
      if (!t.id && !t.uncertain && !pending.has(id)) tickets.delete(id)
    }
    return {rows:results,error:partial||lists.length>16?'partial':undefined}
  }
  async function job(ticket,op) {
    const entry=tickets.get(ticket)
    if (!entry || (await consoleURL()).origin!==entry.base.origin) throw Error('expired')
    const {base,payload}=entry
    const signal=AbortSignal.timeout(12000)
    let result
    if (op==='send' && !entry.id && !entry.uncertain) {
      entry.uncertain=true
      try { result=await request(base,'jobs',signal,payload) }
      catch(e) {
        if (/^(login|HTTP 4)/.test(e.message)) entry.uncertain=false
        throw e
      }
    } else {
      const {jobs}=await request(base,'jobs',signal)
      const matches=jobs.filter(j=>j.sessionId===payload.sessionId && j.track?.id===payload.trackId && (!entry.id || j.id===entry.id))
      if(matches.length===1) result=matches[0]
      if (!matches.length && entry.uncertain) {
        entry.uncertain=false
        return {state:'error',progress:0}
      }
    }
    if(!result?.id || result.sessionId!==payload.sessionId || result.track?.id!==payload.trackId) throw Error('unknown')
    entry.id=result.id
    entry.uncertain=false
    if(result.state==='error' || result.state==='done') entry.id=undefined
    return {state:result.state,progress:Math.min(1,Math.max(0,Number(result.progress)||0)),imported:result.trackId>0}
  }
  return {
    close(){ for(const id of current.keys()) stop(id) },
    async action(op,id,q,drive) {
      if(op==='drives' || (op==='send'||op==='poll') && drops.has(q)) return drops.action(op,q,drive)
      if(op==='forget'){stop(id);drops.clear(id);return}
      if(op==='console') return openLink((await consoleURL()).origin)
      if(op==='send'||op==='poll') {
        if(!pending.has(q)) pending.set(q,job(q,op).catch(()=>({
          state:tickets.get(q)?.uncertain || op==='poll'?'unknown':'error',progress:0
        })).finally(()=>pending.delete(q)))
        return pending.get(q)
      }
      if(!['vk','tidal','engine'].includes(id)) throw Error('source')
      stop(id)
      if(op==='cancel') return
      if(op==='auth' && id!=='engine') q=''
      else if(op!=='search'||typeof q!=='string'||!q.trim()||q.length>256) throw Error('query')
      const c=new AbortController()
      current.set(id,c)
      const timer=setTimeout(()=>c.abort(),25000)
      try { return await (id==='engine'?deck(q,c.signal):web(id,q,c.signal)) }
      catch(e) { return {error:/^(login|HTTP \d+)$/.test(e.message)?e.message:'failed'} }
      finally { clearTimeout(timer); if(current.get(id)===c) current.delete(id) }
    }
  }
}
module.exports={catalog,readRows,rank}
