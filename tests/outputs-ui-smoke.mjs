// node tests/outputs-ui-smoke.mjs <isolated Vite dist> <screens> [--before]
// Never contacts a controller. The local fixture rejects every write.
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'

const dist = await fs.realpath(process.argv[2])
const screens = path.resolve(process.argv[3])
const before = process.argv.includes('--before')
await fs.mkdir(screens, { recursive: true })
const base = JSON.parse(await fs.readFile(new URL('./installed-060-status.json', import.meta.url), 'utf8'))
const route = { protocol: 'ftdi', universe: 1, device: '/dev/ttyUSB0', retainedOption: { example: true } }
const sample = { ...base, running: false, error: '', config: { ...base.config, outputs: [route] } }
const many = [
  route, { protocol: 'udmx', universe: 2, bus: 3, address: 4 },
  ...Array.from({ length: 6 }, (_, i) => ({ protocol: i % 2 ? 'sacn' : 'artnet', universe: i + 3, host: '192.168.1.' + (i + 20) })),
]
let mode = 'loading'
let first
const gate = new Promise(done => { first = done })
const writes = []
const mime = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.svg':'image/svg+xml', '.woff':'font/woff', '.woff2':'font/woff2' }
const server = createServer(async (req,res) => {
  const url = new URL(req.url,'http://127.0.0.1').pathname
  const send = (status,type,data) => { res.writeHead(status, { 'Content-Type':type, 'Cache-Control':'no-store' }); res.end(data) }
  const json = value => send(200,'application/json',JSON.stringify(value))
  try {
    if (!['GET','HEAD'].includes(req.method)) { writes.push(url); return send(405,'text/plain','fixture blocks writes') }
    if (url === '/api/status') {
      await gate
      if (mode === 'offline') return send(503,'text/plain','fixture offline')
      if (mode === 'error') return json({ ...sample, error: 'FTDI write timeout: synthetic adapter error' })
      if (mode === 'running') return json({ ...sample, running:true })
      if (mode === 'many') return json({ ...sample, running:true, config:{ ...sample.config, outputs:many } })
      if (mode === 'empty') return json({ ...sample, config:{ ...sample.config, outputs:[] } })
      return json(sample)
    }
    if (url === '/api/info') return json({ version:'outputs-fixture' })
    if (url === '/api/profiles') return json([])
    const f = url === '/' ? 'index.html' : /^\/assets\/[A-Za-z0-9_.-]+$/.test(url) ? url.slice(1) : null
    if (!f) return send(404,'text/plain','not in fixture')
    const filename = await fs.realpath(path.join(dist,f))
    if (!filename.startsWith(dist+path.sep)) return send(403,'text/plain','not in fixture')
    return send(200,mime[path.extname(filename)] ?? 'application/octet-stream',await fs.readFile(filename))
  } catch { if (!res.headersSent) send(500,'text/plain','fixture failed') }
})
await new Promise((done,fail) => { server.once('error',fail); server.listen(0,'127.0.0.1',done) })
const origin = 'http://127.0.0.1:' + server.address().port
const tmp = await fs.realpath(os.tmpdir())
const profile = await fs.mkdtemp(path.join(tmp,'ozl-outputs-edge-'))
const edge = path.join(process.env['ProgramFiles(x86)'] || 'C:/Program Files (x86)','Microsoft/Edge/Application/msedge.exe')
const child = spawn(edge,[
  '--headless','--disable-gpu','--disable-background-networking','--disable-extensions','--disable-component-update',
  '--disable-sync','--no-first-run','--no-default-browser-check','--no-proxy-server',
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--remote-debugging-address=127.0.0.1',
  '--remote-debugging-port=0','--user-data-dir='+profile,'about:blank',
],{ windowsHide:true, stdio:'ignore' })
const done = new Promise(resolve=>child.once('close',resolve))
const sleep = ms => new Promise(resolve=>setTimeout(resolve,ms))
let socket, id=0
const calls=new Map(), errors=[]
async function until(check,label){
  for (let i=0;i<140;i++){
    const value=await check()
    if(value) return value
    await sleep(55)
  }
  throw Error('Timed out: '+label)
}
function send(method,params={}){
  const n=++id
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{calls.delete(n);reject(Error('CDP deadline '+method))},4500)
    calls.set(n,msg=>{clearTimeout(timer);if(msg.error)reject(Error(msg.error.message));else resolve(msg.result)})
    socket.send(JSON.stringify({id:n,method,params}))
  })
}
async function js(expression){
  const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true})
  assert(!r.exceptionDetails,r.exceptionDetails?.exception?.description||r.exceptionDetails?.text)
  return r.result.value
}
const el = s => 'document.querySelector('+JSON.stringify(s)+')'
const click = s => js(el(s)+'.click()')
const waitFor = s => until(()=>js('!!'+el(s)),s)
const txt = s => js(el(s)+'?.innerText')
const visibleModal = id => '[data-modal-id="'+id+'"][data-state="open"]'
async function size(width,height=768){
  await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false})
  await until(()=>js('innerWidth === '+width), 'viewport '+width)
}
async function openOutputs(label='Выходы'){
  const nav='.rail__btn[aria-label="'+label+'"]'
  await waitFor(nav); await click(nav)
}
async function shot(name){
  await js('document.fonts.ready.then(()=>true)')
  await sleep(150)
  const r=await send('Page.captureScreenshot',{format:'png'})
  await fs.writeFile(path.join(screens,name+'.png'),Buffer.from(r.data,'base64'))
}
function writeInput(selector,value){
  return js(`(() => {
    const node=${el(selector)};
    node.value=${JSON.stringify(value)};
    node.dispatchEvent(new Event('input',{bubbles:true}));
  })()`)
}
const output = '.studio-outputs'
const editor = visibleModal('draft-output-route')
const json = visibleModal('json-outputs')
async function press(key,code,n,text){
  const base={key,code,windowsVirtualKeyCode:n,nativeVirtualKeyCode:n}
  await send('Input.dispatchKeyEvent',{...base,type:'keyDown',...(text?{text,unmodifiedText:text}:{})})
  await send('Input.dispatchKeyEvent',{...base,type:'keyUp'})
}
function footerLayout(){
  return js(`(() => {
    const footer = document.querySelector('.studio-outputs__delivery');
    const style = getComputedStyle(footer);
    const text = [...footer.childNodes].find(node => node.nodeType === 3 && node.textContent.trim());
    const range = document.createRange();
    range.selectNodeContents(text);
    return {
      align: style.alignItems, line: parseFloat(style.lineHeight), font: parseFloat(style.fontSize),
      broken: [...range.getClientRects()].filter(rect => rect.width > 0).length > 1,
      draft: document.querySelector('.studio-outputs__note--draft')
        ? parseFloat(getComputedStyle(document.querySelector('.studio-outputs__note--draft')).lineHeight) : null,
    };
  })()`)
}
function fit(){
  return js(`(() => {
    const root=document.querySelector('.main__body'), body=document.querySelector('.studio-outputs');
    const row=document.querySelector('.studio-outputs__row');
    return root.scrollWidth<=root.clientWidth+1 && body.getBoundingClientRect().right<=innerWidth &&
      (!row || row.getBoundingClientRect().right<=innerWidth);
  })()`)
}
try {
  const port=await until(async()=>{try{return (await fs.readFile(path.join(profile,'DevToolsActivePort'),'utf8')).split(/\r?\n/)[0]}catch{return false}},'Edge')
  const pages=await fetch('http://127.0.0.1:'+port+'/json/list').then(r=>r.json())
  socket=new WebSocket(pages.find(p=>p.type==='page').webSocketDebuggerUrl)
  await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject})
  socket.onmessage=e=>{
    const msg=JSON.parse(e.data)
    if(msg.id&&calls.has(msg.id)){calls.get(msg.id)(msg);calls.delete(msg.id)}
    if(msg.method==='Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.text)
  }
  await send('Page.enable');await send('Runtime.enable');await send('Network.enable')
  await send('Network.setBlockedURLs',{urls:['https://*','http://*.invalid/*']})
  await size(1366)
  await send('Page.navigate',{url:origin})
  await openOutputs()
  if(!before) await waitFor('.studio-outputs__skeleton')
  mode='live'; first()
  if(before) {
    await until(async() => (await txt('.data-table'))?.includes('/dev/ttyUSB0'),'legacy FTDI row')
    await shot('outputs-before-1366')
    await size(375,667)
    await shot('outputs-before-375')
  } else {
    await waitFor('[data-route-state="configured"]')
    assert.match(await txt(output),/USB DMX/)
    assert.match(await txt(output),/\/dev\/ttyUSB0/)
    assert.match(await txt(output),/Юниверс 1/)
    assert.match(await txt(output),/Настроен/)
    assert.match(await txt(output),/Отправка остановлена/)
    assert.match(await txt(output),/не подтверждает приём/)
    assert(await fit())
    const wideFooter = await footerLayout()
    assert.equal(wideFooter.line, wideFooter.font)
    assert.equal(wideFooter.align, 'center')
    assert.equal(wideFooter.broken, false)
    await shot('outputs-after-1366')

    await js(el('[data-testid="outputs-edit-json"]')+'.focus()')
    await press('Enter','Enter',13,'\r')
    await waitFor(json+' textarea')
    const original=JSON.parse(await js(el(json+' textarea')+'.value'))
    assert.equal(original[0].device,'/dev/ttyUSB0')
    await press('Escape','Escape',27)
    await until(()=>js('!'+el(json)),'JSON dialog closes')

    mode='running'
    await waitFor('[data-state="on"].studio-outputs__sending')
    await click('[data-testid="outputs-edit-route"]')
    await waitFor(editor+' form')
    await shot('outputs-edit-form-1366')
    await writeInput(editor+' input[id$="-device"]','/dev/ttyUSB9')
    await click(editor+' button[type="submit"]')
    await waitFor('[data-route-state="draft"]')
    assert.match(await txt(output),/\/dev\/ttyUSB9/)
    assert.match(await txt(output),/Изменения ещё не отправлены|изменения ещё не отправлены/)
    assert.match(await txt(output),/Отправка включена/)
    assert.match(await txt(output),/Применено: 1/)
    assert((await footerLayout()).draft > 13)
    await click('[data-testid="outputs-edit-json"]')
    await waitFor(json+' textarea')
    const edited=JSON.parse(await js(el(json+' textarea')+'.value'))
    assert.equal(edited[0].device,'/dev/ttyUSB9')
    assert.equal(edited[0].retainedOption.example,true)
    await press('Escape','Escape',27)
    await until(()=>js('!'+el(json)),'JSON close after edit')

    await click('[data-testid="outputs-add"]')
    await waitFor(editor+' .ui-select-trigger')
    await click(editor+' .ui-select-trigger')
    await waitFor('.ui-select-menu [role="option"]')
    await js("[...document.querySelectorAll('.ui-select-menu [role=option]')].find(x=>x.textContent.trim()==='Art-Net').click()")
    await waitFor(editor+' input[id$="-host"]')
    await writeInput(editor+' input[id$="-host"]','999.168.0.2')
    await click(editor+' button[type="submit"]')
    assert.match(await txt(editor+' [role=alert]'),/IPv4/)
    assert.equal(await js("document.querySelectorAll('.studio-outputs__row').length"),1)
    await writeInput(editor+' input[id$="-host"]','192.168.0.2')
    await click(editor+' button[type="submit"]')
    await until(()=>js("document.querySelectorAll('.studio-outputs__row[data-route-state=draft]').length===2"),'both routes in draft')

    mode='many'
    await send('Page.reload')
    await openOutputs()
    await until(()=>js("document.querySelectorAll('.studio-outputs__row').length===8"),'maximum list')
    assert(await js(el('[data-testid="outputs-add"]')+'.disabled'))
    assert.match(await txt(output),/Шина 3, адрес 4/)
    await size(375,667)
    assert(await fit())
    await shot('outputs-many-375')
    await size(320,667)
    assert(await fit())
    const narrowFooter = await footerLayout()
    assert.equal(narrowFooter.broken, true)
    assert.match(narrowFooter.align, /^(?:flex-start|flow-start|start)$/)
    assert(narrowFooter.line > narrowFooter.font * 1.3)

    mode='offline'
    await waitFor('[data-route-state="lastKnown"]')
    assert.match(await txt(output),/Статус отправки неизвестен/)
    assert.doesNotMatch(await txt(output),/Отправка включена/)
    mode='error'
    await waitFor('.studio-outputs__fault')
    assert.match(await txt(output),/FTDI write timeout/)
    assert.match(await txt(output),/Отправка остановлена/)
    assert(await waitFor('[data-route-state="configured"]'))
    mode='empty'
    await waitFor('.studio-outputs__empty')
    assert.match(await txt(output),/Выбери USB или сетевой выход/)
    assert(await fit())

    mode='live'
    await waitFor('[data-route-state="configured"]')
    await size(375,667)
    await shot('outputs-after-375')
    await js("localStorage.setItem('ozldmx.appearance',JSON.stringify({theme:'light',lang:'en'}))")
    await send('Page.reload')
    await openOutputs('Outputs')
    await waitFor('[data-route-state="configured"]')
    assert.match(await txt(output),/Output stopped/)
    assert.equal(await js('getComputedStyle(document.documentElement).colorScheme'),'light')
    assert(await fit())
    await shot('outputs-light-375')
    console.log('PASS: Outputs 1366/375/320, FTDI and all eight routes, active vs draft vs last known, fault/empty state, keyboard JSON, validated draft form, preserved unknown fields; 0 writes')
  }
  assert.deepEqual(errors,[])
  assert.deepEqual(writes,[])
} finally {
  first()
  if (socket?.readyState===WebSocket.OPEN) { await send('Browser.close').catch(()=>{}); socket.close() }
  if (child.exitCode===null && child.signalCode===null) child.kill()
  await Promise.race([done,sleep(1500)])
  server.closeAllConnections()
  await new Promise(resolve=>server.close(resolve))
  const real=await fs.realpath(profile).catch(()=>null)
  if(real && path.dirname(real)===tmp && /^ozl-outputs-edge-[A-Za-z0-9]+$/.test(path.basename(real))){
    await fs.rm(real,{recursive:true,force:true,maxRetries:4,retryDelay:180}).catch(()=>{})
  }
}
