// Run on an isolated Vite snapshot. Only a private loopback mock is contacted.
// node tests/audio-flow-ui-smoke.mjs <temp-dist> [temp-screens]
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { audioFlow } from '../web/src/components/audio/audioFlow.ts'

if (!process.argv[2]) throw Error('Supply an isolated frontend build path')
const dist = await fs.realpath(process.argv[2])
const shots = process.argv[3] ? path.resolve(process.argv[3]) : null
if (shots) await fs.mkdir(shots, { recursive: true })
const tmp = await fs.realpath(os.tmpdir())
const profile = await fs.mkdtemp(path.join(tmp, 'ozl-audio-smoke-'))
const writes = []
const base = {
  running: false,
  config: {
    outputs: [{ protocol:'artnet', universe: 1, host: 'fixture.invalid' }],
    patch: [{ universe: 2, address: 1, profile: 'fixture' }],
    musicMode: 'hybrid', showProgram: 'music', showStyle: 'balanced',
    showPhraseBeats: 16, audioGain: 2, audioGateDB: -60, followDeck: true,
  },
  profiles: { fixture: ['intensity'] },
  capabilities: { audioReactive: 1, lightingShow: 1, showDirector: 1 },
  audio: {
    enabled: true, available: true, source: 'Engine master tap', state: 'silent', ageMs: 28,
    dbFS: -68, sampleRate: 48000, level: 0, bass: .11, mid: .1, high: .09, hit: 0,
    spectrum: Array.from({length: 16}, (_, i) => (i + 3) / 30),
    spectrumHz: Array.from({length: 16}, (_, i) => 40 * 1.5**i),
  },
  clock: { source: 'deck', sourceOrigin: 'local', deck: 1, bpm: 127.94, beat: 2.4, playing: true },
  showDirector: { stage: 'break' },
  frames: { 2: [0, 170, ...Array(510).fill(0)] },
}
assert.equal(audioFlow(base, base.audio, true, false).input.state, 'silent')
let state = structuredClone(base)
let offline = false
const mime = { '.js':'text/javascript', '.css':'text/css', '.html':'text/html', '.woff':'font/woff', '.woff2':'font/woff2' }
const server = createServer(async (req,res) => {
  const route = new URL(req.url, 'http://127.0.0.1').pathname
  const reply = (type, value, code = 200) => {
    res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' }); res.end(value)
  }
  const json = (value, code) => reply('application/json', JSON.stringify(value), code)
  if (req.method !== 'GET') { writes.push(route); return reply('text/plain', 'read-only mock', 405) }
  if (route === '/api/status') return offline ? json({ error:'offline fixture' }, 503) : json(state)
  if (route === '/api/info') return json({ version:'test fixture' })
  if (route === '/api/profiles') return json([])
  const rel = route === '/' ? 'index.html' : /^\/assets\/[a-zA-Z0-9_.-]+$/.test(route) ? route.slice(1) : null
  if (!rel) return reply('text/plain', '', 404)
  try {
    const file = await fs.realpath(path.join(dist, rel))
    if (![dist,path.join(dist,'assets')].includes(path.dirname(file))) return reply('text/plain','',404)
    reply(mime[path.extname(file)] || 'application/octet-stream', await fs.readFile(file))
  } catch { if(!res.headersSent) reply('text/plain','',404) }
})
await new Promise((r,j) => {server.once('error',j);server.listen(0,'127.0.0.1',r)})
const origin = `http://127.0.0.1:${server.address().port}`
const exe = path.join(process.env['ProgramFiles(x86)'] || 'C:/Program Files (x86)','Microsoft/Edge/Application/msedge.exe')
const browser = spawn(exe, [
  '--headless','--disable-gpu','--disable-extensions','--disable-sync','--disable-background-networking',
  '--disable-component-update','--no-first-run','--no-default-browser-check',
  '--remote-debugging-address=127.0.0.1','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank',
], {windowsHide:true,stdio:'ignore'})
const done = new Promise(r => browser.once('exit',r))
const errors = []
browser.on('error',e=>errors.push(e.message))
let socket, id=0
const calls = new Map()
const wait = ms => new Promise(r=>setTimeout(r,ms))
async function until(test, name) {
  for (let i=0;i<130;i++) { const valid = await test(); if(valid) return valid; await wait(50) }
  throw Error('Timed out: '+name)
}
function send(method, params={}) {
  return new Promise((resolve,reject) => {
    const key=++id
    const timeout=setTimeout(()=>{calls.delete(key);reject(Error('CDP: '+method))},7000)
    calls.set(key,msg=>{clearTimeout(timeout);msg.error?reject(Error(msg.error.message)):resolve(msg.result)})
    socket.send(JSON.stringify({id:key,method,params}))
  })
}
async function js(expression) {
  const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true})
  if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)
  return r.result.value
}
const el=s=>`document.querySelector(${JSON.stringify(s)})`
const exists=s=>until(()=>js('!!'+el(s)),s)
const click=s=>js(el(s)+'.click()')
const step=(id,name)=>`.audio-flow [data-step="${id}"][data-state="${name}"]`
const viewport=(width,height)=>send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false})
async function screenshot(name) {
  if (!shots) return
  await js('document.fonts.ready.then(()=>true)')
  const r=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false})
  await fs.writeFile(path.join(shots,name+'.png'),Buffer.from(r.data,'base64'))
}
async function testNumericLayout() {
  const measurements = {}
  const level = '.audio-flow [data-metric="level"] dd'
  for(const width of [1366,900,375,320]){
    await viewport(width,width<400?720:768)
    await until(()=>js('innerWidth==='+width),'metrics viewport '+width)
    await js('document.fonts.ready.then(()=>true)')
    await js('Promise.all(document.getAnimations().filter(a=>a.effect.getTiming().iterations===1).map(a=>a.finished.catch(()=>{}))).then(()=>true)')
    let expected
    const cases = {}
    for(const value of [-9.3,-12.9,-100,-119.9,null]){
      state={...base,audio:{...base.audio,state:'listening',dbFS:value}}
      const label=value===null?'—':new Intl.NumberFormat('ru',{maximumFractionDigits:1}).format(value)+' dBFS'
      await until(()=>js(el(level)+'.innerText.trim().startsWith('+JSON.stringify(label)+')'),'live level '+label)
      const layout=await js(`(() => {
        const strip=${el('.audio-flow__steps')};
        const input=strip.querySelector('[data-step="input"]');
        const metrics=input.querySelector('.audio-flow__input-metrics');
        const rect=node=>{
          const r=node.getBoundingClientRect();
          return [r.left,r.top-strip.getBoundingClientRect().top,r.width,r.height].map(n=>Math.round(n*64)/64);
        };
        const level=metrics.querySelector('[data-metric=level] dd');
        const gate=metrics.querySelector('[data-metric=threshold] dd');
        return {
          steps:[...strip.children].map(rect), metrics:[...metrics.children].map(rect), numberBoxes:[rect(level),rect(gate)],
          levelFits:level.scrollWidth<=level.clientWidth+1, thresholdFits:gate.scrollWidth<=gate.clientWidth+1,
          gate:gate.innerText.trim(), columns:getComputedStyle(metrics).gridTemplateColumns,
        };
      })()`)
      assert(layout.levelFits&&layout.thresholdFits,'all number glyphs fit their fixed boxes')
      assert.equal(layout.gate,'-60 dBFS')
      if(expected) assert.deepEqual(layout,expected,'live number must not move chips, cards or neighbors at '+width)
      else expected=layout
      cases[value===null?'missing':String(value)]=layout
      if(value===-12.9 && [1366,375].includes(width)) await screenshot('audio-live-fixed-'+width)
    }
    measurements[width]=cases
  }
  assert(measurements[1366]['-9.3'].steps[0][2] >= 300, 'two readable columns in desktop settings')
  assert.equal(measurements[1366]['-9.3'].columns.split(' ').length,2,'wide cards align level and gate')
  await viewport(1366,768)
  state=base
  await exists(step('input','silent'))
  return measurements
}
try {
  const port=await until(async()=>{try{return (await fs.readFile(path.join(profile,'DevToolsActivePort'),'utf8')).split(/\r?\n/)[0]}catch{return ''}},'isolated Edge')
  const pages=await fetch('http://127.0.0.1:'+port+'/json/list').then(r=>r.json())
  socket=new WebSocket(pages.find(p=>p.type==='page').webSocketDebuggerUrl)
  await new Promise((r,j)=>{socket.onopen=r;socket.onerror=j})
  socket.onmessage=e=>{
    const m=JSON.parse(e.data)
    if(m.id && calls.has(m.id)){calls.get(m.id)(m);calls.delete(m.id)}
    if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.text)
    if(m.method==='Runtime.consoleAPICalled' && m.params.type==='warning'){
      const text=m.params.args.map(a=>a.value||'').join(' ')
      if(/Not found|Missing required prop/.test(text))errors.push(text)
    }
  }
  await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable')
  await send('Network.setBlockedURLs',{urls:['https://*','http://*.invalid/*']})
  await viewport(1366,768)
  await send('Page.navigate',{url:origin})
  await exists('.rail__btn:last-child')
  await click('.rail__btn:last-child')
  await exists('#studio-setting-audio')
  await click('#studio-setting-audio')
  await exists('.audio-settings__details')
  assert.equal(await js(el('.audio-settings__details')+'.open'),false)
  await click('.audio-settings__details > summary')
  await exists(step('input','silent'))
  assert.match(await js(el(step('input','silent'))+'.innerText'), /ниже порога[\s\S]*-68 dBFS[\s\S]*-60 dBFS/)
  assert.match(await js(el(step('rhythm','deck'))+'.innerText'), /127[,.]94 BPM[\s\S]*Дека 1[\s\S]*3 из 4/)
  assert.match(await js(el(step('decision','break'))+'.innerText'),/Пауза/)
  assert.match(await js(el(step('transport','stopped'))+'.innerText'),/остановлен[\s\S]*Art-Net[\s\S]*Нет маршрута: U2[\s\S]*только рассчитан/)
  assert.equal(await js("document.querySelectorAll('.audio-settings .aspectrum__col').length"),16)
  const desktopPath = await js(`(() => {
    const steps = document.querySelector('.audio-flow__steps');
    const head = getComputedStyle(steps.querySelector('h3'));
    const tempo = getComputedStyle(steps.querySelector('[data-step=rhythm] .audio-flow__status'));
    return {
      columns: getComputedStyle(steps).gridTemplateColumns, metrics: steps.querySelectorAll('[data-kind=metric], [data-metric]').length,
      tempo: parseFloat(tempo.fontSize), head: parseFloat(head.fontSize),
    };
  })()`)
  assert.equal(desktopPath.columns.split(' ').length, 2)
  assert(desktopPath.metrics >= 4)
  assert(desktopPath.tempo >= desktopPath.head + 5)
  await screenshot('audio-silent-preview')

  const help = '.audio-flow__frame-help'
  assert.match(await js(el(help+' summary')+'.innerText'), /О кадре DMX/)
  assert.equal(await js(el(help)+'.open'),false)
  assert(!/не доказывает приём/.test(await js(el('.audio-flow')+'.innerText')))
  await send('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9})
  await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9})
  await js(el(help+' summary')+'.focus()')
  assert(await js(el(help+' summary')+'.matches(":focus-visible")'))
  const pressEnter = async () => {
    const key={key:'Enter',code:'Enter',windowsVirtualKeyCode:13}
    await send('Input.dispatchKeyEvent',{type:'keyDown',...key,text:'\r',unmodifiedText:'\r'})
    await send('Input.dispatchKeyEvent',{type:'keyUp',...key})
  }
  await pressEnter()
  await until(()=>js(el(help)+'.open'),'keyboard opens frame help')
  assert.match(await js(el(help)+'.innerText'),/не доказывает приём[\s\S]*«Мониторе»/)
  await screenshot('audio-dmx-help-open')
  await pressEnter()
  await until(()=>js('!'+el(help)+'.open'),'keyboard closes frame help')
  await js(el(help+' summary')+'.blur()')

  // The original card changed its row geometry when -9.3 became -12.9 on air.
  // Check all values at the narrow desktop card, a wide card, and mobile.
  const layout = await testNumericLayout()
  if(shots) await fs.writeFile(path.join(shots,'audio-stable-metrics.json'),JSON.stringify(layout,null,2)+'\n')

  state = { ...base, showDirector: { stage: 'groove' } }
  await exists(step('decision','groove'))
  assert.match(await js(el(step('decision','groove'))+'.innerText'), /Грув[\s\S]*Гибрид/)
  await viewport(900,768)
  assert.equal(await js("getComputedStyle(document.querySelector('.audio-flow__steps')).gridTemplateColumns.split(' ').length"),2)
  await screenshot('audio-groove-medium')
  await viewport(1366,768)
  state = base
  await exists(step('decision','break'))

  await click('.audio-settings button[aria-label="Режим"]')
  await exists('.ui-select-menu [role=option]')
  await js("Array.from(document.querySelectorAll('.ui-select-menu [role=option]')).find(b=>b.innerText.trim()==='По темпу').click()")
  await until(()=>js(el('.audio-flow__heading')+'.innerText.includes("Черновик не применён")'),'unapplied mode')
  assert.match(await js(el(step('decision','break'))+'.innerText'),/Гибрид/)
  assert(await js('!!'+el(step('input','silent'))))
  assert.deepEqual(writes,[])

  state={...base,running:true,audio:{...base.audio,state:'busy',available:false,error:'mock input busy'}}
  await exists(step('input','busy')); await exists(step('transport','sending'))
  assert.match(await js(el(step('transport','sending'))+'.innerText'),/Отправка включена[\s\S]*Кадр хелпера/)
  assert.match(await js(el(step('input','busy'))+'.textContent'),/mock input busy/)
  assert.equal(await js("document.querySelectorAll('.audio-settings .aspectrum__col, .audio-settings [role=meter]').length"),0)

  state={...state,error:'synthetic output fault'}
  await exists('.audio-flow [data-step="transport"][data-tone="error"]')
  assert.match(await js(el('.audio-flow [data-step="transport"] .audio-flow__status')+'.textContent'),/ошибку выхода/)
  assert.equal(await js(el(help)+'.open'),false)
  await click('.audio-flow [data-step="transport"] .audio-flow__details summary')
  assert.match(await js(el('.audio-flow [data-step="transport"] .audio-flow__details')+'.innerText'),/synthetic output fault/)

  state={...base,audio:{...base.audio,state:'stale',available:false}}
  await exists(step('input','stale'))
  assert(!/dBFS/.test(await js(el(step('input','stale'))+'.innerText.split("Применённый порог")[0]')))

  state={...base,config:{...base.config,musicMode:'beat'},audio:{...base.audio,state:'off',available:false,enabled:false},
    showDirector:{stage:'beat'}, clock:{source:'manual',sourceOrigin:'manual',deck:0,bpm:122.5,beat:1.8,playing:false}}
  await exists(step('input','beatOnly')); await exists(step('rhythm','fallback'))
  assert.match(await js(el(step('rhythm','fallback'))+'.innerText'),/Резервный BPM/)
  assert(!/(из 4|Дека на паузе)/.test(await js(el(step('rhythm','fallback'))+'.innerText')))

  await viewport(375,667)
  await until(()=>js('innerWidth===375'),'narrow viewport')
  assert(await js(`(()=>{const list=${el('.audio-flow__steps')};return list.scrollWidth<=list.clientWidth&&[...list.children].every(x=>x.getBoundingClientRect().right<=innerWidth)})()`))
  assert.equal(await js("getComputedStyle(document.querySelector('.audio-flow__steps')).gridTemplateColumns.split(' ').length"),1)
  assert.equal(await js(el(help)+'.open'),false)
  await screenshot('audio-narrow')
  await send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1})
  await until(()=>js('matchMedia("(pointer:coarse)").matches'),'touch pointer')
  await js(el(help+' summary')+'.scrollIntoView({block:"center"})')
  const touch = await js(`(() => {
    const r=${el(help+' summary')}.getBoundingClientRect()
    return {x:r.left+r.width/2,y:r.top+r.height/2,height:r.height}
  })()`)
  assert(touch.height>=44,'coarse pointer has a generous target')
  const tap = async () => {
    await send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:touch.x,y:touch.y}]})
    await send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
  }
  await tap()
  await until(()=>js(el(help)+'.open'),'touch opens frame help')
  await screenshot('audio-dmx-help-touch')
  await js(el(help+' summary')+'.click()')
  await until(()=>js('!'+el(help)+'.open'),'touch help can close')
  await send('Emulation.setTouchEmulationEnabled',{enabled:false})
  offline=true
  await exists(step('input','offline')); await exists(step('transport','offline'))
  assert(!/(122[,.]5|Art-Net|U2)/.test(await js(el('.audio-flow')+'.innerText')))
  offline=false

  await js("(()=>{const a=JSON.parse(localStorage.getItem('ozldmx.appearance'));a.lang='en';a.theme='light';localStorage.setItem('ozldmx.appearance',JSON.stringify(a));})()")
  await send('Page.reload')
  await viewport(1366,768)
  await exists('.rail__btn:last-child')
  await click('.rail__btn:last-child')
  await exists('#studio-setting-audio')
  await click('#studio-setting-audio')
  await exists('.audio-settings__details')
  assert.equal(await js(el('.audio-settings__details')+'.open'),false)
  await click('.audio-settings__details > summary')
  await exists(step('input','beatOnly'))
  assert.match(await js(el('.audio-flow')+'.innerText'),/Signal path[\s\S]*Audio not needed[\s\S]*Console BPM fallback[\s\S]*Computed preview/)
  assert.match(await js(el(help+' summary')+'.innerText'),/About the DMX frame/)
  await click(help+' summary')
  assert.match(await js(el(help)+'.innerText'),/A frame does not prove[\s\S]*Monitor/)
  await screenshot('audio-en-light')
  assert.deepEqual(errors,[])
  assert.deepEqual(writes,[])
  console.log('PASS: Audio signal/gate/BPM/stage/DMX separation, stable dBFS chip/card geometry, accessible frame help, reportable output errors, pending draft, stale/busy/offline, real spectrum, RU/EN, no writes')
} finally {
  if(socket?.readyState===1)await send('Browser.close').catch(()=>{})
  socket?.close();server.closeAllConnections();server.close()
  if(browser.exitCode===null)browser.kill()
  await Promise.race([done,wait(1200)])
  const resolved=await fs.realpath(profile).catch(()=>'')
  if(resolved && path.dirname(resolved)===tmp && /^ozl-audio-smoke-[a-z0-9]+$/i.test(path.basename(resolved))){
    await fs.rm(resolved,{recursive:true,force:true,maxRetries:3,retryDelay:200}).catch(()=>{})
  }
}
