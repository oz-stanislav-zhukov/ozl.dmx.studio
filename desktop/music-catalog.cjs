'use strict'
const { randomUUID } = require('node:crypto')
const { validConsole } = require('./policy.cjs')
const { fold } = require('./numark-library.cjs')

// The query is not sent until the service itself shows an authenticated account.
function signedIn(provider) {
  if (/^(login|id)\./.test(location.hostname)) return false
  return provider==='vk'
    ? Number(window.vk?.id)>0 || !!document.querySelector('#top_profile_link, #l_pr, [data-testid="top_profile_button"], .TopNavBtn__profileImg')
    : !!document.querySelector('[data-test="profile-button"], [data-test="user-profile"], [data-test="user-menu"], a[href="/settings/account"]')
}
// Never return media URLs or provider session data over IPC.
function readRows(provider) {
  const vk = provider === 'vk'
  const rows = document.querySelectorAll(vk
    ? '.audio_row, [data-full-id][data-audio], [class*="AudioRow_root"], [data-testid="audio_row"]'
    : '[data-test="track-row"], [data-test="track-list-row"], [class*="trackRow_"], [role="row"]')
  const hits = []
  function identity(row) {
    const record=row.closest('[data-audio-id]')?.getAttribute('data-audio-id')
    if(record && /^-?\d+_\d+$/.test(record)) return record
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
    // Album and playlist links do not identify a recording.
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
    const id = vk ? identity(row) : row.querySelector('a[href*="/track/"]')?.href.match(/\/track\/(\d+)/)?.[1]
    const download = row.querySelector('a[download]')?.href
    const mediaType = vk ? /\.(?:mp3|flac|wav|m3u8)(?:[?#]|$)/i : /\.(?:mp3|flac|wav)(?:[?#]|$)/i
    const file = download && /^https:\/\//i.test(download) && mediaType.test(download) ? download : undefined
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
          hits.push({title:lines[0].slice(0,240),artist:lines[1].slice(0,240),time:lines[2],
            id:vk?identity(row):undefined})
        }
        break
      }
      if (hits.length>=40) break
    }
  }
  return {hits, login: !!document.querySelector('input[type=password],input[type=tel],#index_login,.VkIdForm') ||
    /^(login|id)\./.test(location.hostname)}
}

const norm = fold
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
function matchingRows(rows, query) {
  const words = norm(query).split(' ').filter(Boolean)
  return rows.filter(row => typeof row.artist === 'string' && typeof row.title === 'string' &&
    words.length > 0 && words.every(word => norm(row.artist + ' ' + row.title).includes(word)))
}

function catalog({parent,session,WebContentsView,profile,allowed,destination,getBridgeInfo,openLink,library,access}) {
  const drops = require('./music-drop.cjs').transfers({session,parent,consoleURL,request,backup:library?.backup})
  const listed = new Map()
  const current = new Map(), tickets = new Map(), pending = new Map()
  function stop(id) {
    current.get(id)?.abort()
    current.delete(id)
  }
  // Scope every observed manifest to the isolated player that started it.
  const observers=new Map()
  const watched=new WeakSet()
  function observe(s,wc) {
    if(!watched.has(s)){
      s.webRequest.onHeadersReceived({urls:[
        'https://*.okcdn.ru/*','https://*.vkuseraudio.ru/*','https://*.vkuseraudio.net/*',
        'https://*.vkuseraudio.com/*'
      ]},(event,cb)=>{
        cb({cancel:false})
        const seen=observers.get(event.webContentsId)
        if(!seen || ![200,206].includes(event.statusCode)) return
        const type=Object.entries(event.responseHeaders||{}).find(([k])=>k.toLowerCase()==='content-type')?.[1]?.[0]
        const u=new URL(event.url)
        const dash=u.hostname.endsWith('.okcdn.ru') && /^application\/dash\+xml\b/i.test(type)
        const mp3=event.resourceType==='media' && /\.mp3$/i.test(u.pathname) && /^audio\/mpeg\b/i.test(type)
        if(dash || mp3){
          seen.delete(event.url)
          seen.set(event.url,dash?{dash:event.url}:{mp3:event.url})
          if(seen.size>8) seen.delete(seen.keys().next().value)
        }
      })
      watched.add(s)
    }
    observers.set(wc.id,new Map())
  }
  async function playback(wc,record,signal) {
    if(!/^-?\d+_\d+$/.test(record.link)) return {error:'ambiguous'}
    const state=(key,start)=>{
      const row=document.querySelector('[data-audio-id="'+key+'"]')
      if(!row) return false
      const buttons=Array.from(row.querySelectorAll('[aria-label]'))
      const pause=buttons.find(b=>/пауз|pause/i.test(b.getAttribute('aria-label')))
      if(pause) {
        if(start==='stop') pause.click()
        return true
      }
      if(start==='stop') return false
      if(start) buttons.find(b=>/начать прослушивание|воспроизвести|play/i.test(b.getAttribute('aria-label')))?.click()
      return false
    }
    const list=observers.get(wc.id)
    const prior=[...list.values()]
    list.clear()
    const check=action=>wc.executeJavaScript('('+state.toString()+')('+JSON.stringify(record.link)+','+JSON.stringify(action)+')',true)
    try {
      for(let n=0;n<65 && !signal.aborted;n++){
        const playing=await check(n===0)
        if(playing && n>=8 && list.size){
          // The first request may belong to the previously playing track.
          // Prefer the latest request and verify its length before import.
          if(n>=18 || [...list.values()].some(v=>v.mp3)) return [...list.values()].at(-1)
        }
        if(playing && n>=35 && !list.size && prior.length===1) return prior[0]
        await new Promise(r=>setTimeout(r,200))
      }
      return {error:'stream'}
    } finally {
      if(!wc.isDestroyed()) await check('stop').catch(()=>{})
    }
  }
  async function web(id,q,signal,selected) {
    const WindowType = id==='vk' ? require('electron').BrowserWindow : WebContentsView
    const view = new WindowType({show:false,webPreferences:{session:profile(id),backgroundThrottling:false,sandbox:true,contextIsolation:true,nodeIntegration:false}})
    view.setBounds({x:0,y:0,width:1120,height:780})
    const wc = view.webContents
    wc.setWindowOpenHandler(()=>({action:'deny'}))
    wc.setAudioMuted(true)
    if(id==='vk') observe(wc.session,wc)
    const viewID=wc.id
    const dispose = () => {
      observers.delete(viewID)
      if (!wc.isDestroyed()) {
        if(id==='vk') view.destroy()
        else wc.close({waitForBeforeUnload:false})
      }
    }
    signal.addEventListener('abort',dispose,{once:true})
    let retained=false
    let status = 0
    wc.on('did-navigate',(_,url,code)=>{status=code})
    try {
      const load=url=>new Promise((resolve,reject)=>{
        wc.once('dom-ready',resolve)
        wc.once('destroyed',()=>reject(Error('closed')))
        wc.loadURL(url).catch(reject)
      })
      await load(id==='vk'?'https://vk.ru/music':'https://tidal.com/')
      if(status>=400) return {error:'login'}
      let ok=false
      for(let i=0;i<50 && !signal.aborted;i++) {
        if(!allowed(id,wc.getURL())) break
        ok=await wc.executeJavaScript('('+signedIn.toString()+')("'+id+'")')
        if(ok) break
        await new Promise(r=>setTimeout(r,200))
      }
      if(!ok) return {error:'login'}
      if(!q) return {ready:true}
      const submit=async()=>wc.executeJavaScript('('+((value)=>{
        const input=document.querySelector('input[placeholder="Поиск музыки"],input[placeholder="Search music"]')
        if(!input) return false
        input.focus()
        const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set
        set.call(input,'')
        input.dispatchEvent(new Event('input',{bubbles:true}))
        set.call(input,value)
        input.dispatchEvent(new Event('input',{bubbles:true}))
        return true
      }).toString()+')('+JSON.stringify(q)+')',true)
      await wc.loadURL(destination(id,q))
      let submitted=false
      if (status >= 400) return {error:'HTTP '+status}
      for (let i=0;i<55;i++) {
        if (signal.aborted || !allowed(id,wc.getURL())) break
        const {hits,login} = await wc.executeJavaScript('('+readRows.toString()+')("'+id+'")')
        const matches = matchingRows(hits, q)
        if(id==='vk' && !matches.length && i>=6 && !submitted && i%3===0) submitted=await submit()
        if(selected) {
          if(matches.some(h=>h.id===selected.link && h.time===selected.time))
            return await playback(wc,selected,signal)
        } else if (matches.length) {
          // A second VK page can restore a different track before the
          // requested search completes. Keep this exact result view briefly.
          let busy=false
          const lookup=async row=>{
            if(wc.isDestroyed() || busy) return web('vk',q,AbortSignal.timeout(40000),row)
            busy=true
            try { return await playback(wc,row,signal) }
            finally { busy=false }
          }
          if(id==='vk' && !signal.aborted){
            retained=true
            const release=setTimeout(dispose,120000)
            release.unref()
            wc.once('destroyed',()=>clearTimeout(release))
          }
          const rows = matches.map(h=>drops.register({
            title:h.title.slice(0,240),artist:h.artist.slice(0,240),time:String(h.time).slice(0,7),source:id,
            link:typeof h.id==='string' && (id==='vk'?/^-?\d+_\d+$/:/^\d+$/).test(h.id) ? h.id : ''
          },h.file,id==='vk' && /^-?\d+_\d+$/.test(h.id) ? lookup : undefined))
          return {rows:rank(rows,q)}
        }
        if (login) return {error:'login'}
        await new Promise(r=>setTimeout(r,350))
      }
      return {error:selected?'ambiguous':'empty'}
    } finally { if(!retained) dispose() }
  }
  async function consoleURL() {
    const url = (await getBridgeInfo()).consoleURL
    if (!validConsole(url,url)) throw Error('console')
    return new URL(url)
  }
  const host = async () => String((await getBridgeInfo()).sshHost || '')
  async function request(base,path,signal,body,again=true) {
    const s = session.fromPartition('console-'+base.port)
    const res = await s.fetch(base.origin+'/api/'+path,{redirect:'error',credentials:'include',cache:'no-store',signal,
      ...(body ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)} : {})})
    if (res.status===401 && again && await access?.().signIn(base,s,await host()).catch(()=>false)) return request(base,path,signal,body,false)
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
        const place=base.origin+'|'+s.id+'|'+item.id
        let known=listed.get(place)
        if(!known || Date.now()-known.at>600000) {
          known={at:Date.now(),tracks:await request(base,'sessions/'+s.id+'/tracks?playlist='+encodeURIComponent(item.id),signal)}
          listed.set(place,known)
          if(listed.size>64) listed.delete(listed.keys().next().value)
        }
        const tracks = known.tracks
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
      if(op==='library') return library ? library.find(q) : {ok:false,results:[]}
      if(op==='console-status') {
        const saved = !!await access?.().saved(await host().catch(()=>''))
        const error = await consoleURL().then(base=>request(base,'drives',AbortSignal.timeout(8000)))
          .then(()=>'',e=>e.message==='login'?'login':'offline')
        return {saved,connected:!error,error}
      }
      if(op==='console-save') {
        const base = await consoleURL().catch(()=>null)
        if(!base) return {error:'offline'}
        const result = await access().save(base,session.fromPartition('console-'+base.port),await host(),q)
        return result==='ok' ? {saved:true,connected:true} : {error:result==='failed'?'offline':result}
      }
      if(op==='console-clear') {
        await access?.().clear()
        const base = await consoleURL().catch(()=>null)
        if(base) await session.fromPartition('console-'+base.port).clearStorageData({storages:['cookies']})
        return {saved:false,connected:false}
      }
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
      const timer=setTimeout(()=>c.abort(),45000)
      try { return await (id==='engine'?deck(q,c.signal):web(id,q,c.signal)) }
      catch(e) { return {error:/^(login|HTTP \d+)$/.test(e.message)?e.message:'failed'} }
      finally { clearTimeout(timer); if(id!=='vk' && current.get(id)===c) current.delete(id) }
    }
  }
}
module.exports={catalog,readRows,rank,matchingRows}
