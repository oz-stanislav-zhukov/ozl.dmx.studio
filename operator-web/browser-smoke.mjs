// Called only by browser_test.go against ephemeral TLS fixture servers.
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { spawn } from 'node:child_process'

const [, , target, edge, trust] = process.argv
const url = new URL(target)
const code = process.env.OZL_OPERATOR_FAKE_CODE
assert.equal(url.protocol, 'https:')
assert.equal(url.hostname, '127.0.0.1')
assert(url.port && /^[0-9a-f]{64}$/.test(code) && /^[A-Za-z0-9+/=]{44}$/.test(trust))

const tmp = await fs.realpath(os.tmpdir())
const profile = await fs.mkdtemp(path.join(tmp, 'ozl-operator-e2e-'))
const chrome = spawn(edge, ['--headless', '--disable-gpu', '--disable-background-networking', '--disable-component-update',
  '--no-first-run', '--no-proxy-server', '--disable-sync', '--disable-extensions', '--no-default-browser-check', '--remote-debugging-address=127.0.0.1',
  '--remote-debugging-port=0', '--user-data-dir=' + profile, '--ignore-certificate-errors-spki-list=' + trust, 'about:blank'],
{ stdio: 'ignore', windowsHide: true })
let launchError
chrome.on('error', e => { launchError = e })
const closed = new Promise(r => chrome.once('close', r))
const wait = ms => new Promise(r => setTimeout(r, ms))
let ws, browserEndpoint, sequence = 0
const pending = new Map()
const problems = []
const unexpected = []
async function until(fn, name) {
  for (let i = 0; i < 100; i++) {
    if (launchError) throw launchError
    const result = await fn()
    if (result) return result
    await wait(65)
  }
  throw Error('Timed out: ' + name)
}
function cdp(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++sequence
    const timer = setTimeout(() => { pending.delete(id); reject(Error(method)) }, 6000)
    pending.set(id, reply => { clearTimeout(timer); reply.error ? reject(Error(reply.error.message)) : resolve(reply.result) })
    ws.send(JSON.stringify({ id, method, params }))
  })
}
async function js(expression) {
  const r = await cdp('Runtime.evaluate', { expression, returnByValue: true })
  if (r.exceptionDetails) throw Error(r.exceptionDetails.text)
  return r.result.value
}
function size(width, height) {
  return cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
}

try {
  const [debug, browserPath] = await until(async () => {
    try {
      const fields = (await fs.readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).split(/\r?\n/)
      return /^[1-9][0-9]{3,4}$/.test(fields[0]) && /^\/devtools\/browser\/[0-9a-f-]{36}$/.test(fields[1]) ? fields : null
    } catch { return null }
  }, 'headless port')
  browserEndpoint = 'ws://127.0.0.1:' + debug + browserPath
  const pages = await fetch('http://127.0.0.1:' + debug + '/json/list').then(r => r.json())
  ws = new WebSocket(pages.find(p => p.type === 'page').webSocketDebuggerUrl)
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j })
  ws.onmessage = e => {
    const reply = JSON.parse(e.data)
    if (pending.has(reply.id)) { pending.get(reply.id)(reply); pending.delete(reply.id) }
    if (reply.method === 'Runtime.exceptionThrown') problems.push(reply.params.exceptionDetails.text)
    if (reply.method === 'Network.requestWillBeSent') {
      const req = reply.params.request
      if (!req.url.startsWith(target + '/')) return // Chromium's blank bootstrap document or its in-memory artwork blob.
      const rel = req.url.slice(target.length)
      const reads = /^(?:\/|\/favicon\.ico|\/assets\/(?:login\.js|operator\.css|overview\.js|fixture-manual\.js)|\/api\/operator\/(?:session|status|media\/[12]\/[A-Za-z0-9_-]+\/(?:artwork|waveform)))$/
      const writes = /^\/api\/operator\/(?:login|fixture)$/
      if ((req.method !== 'GET' || !reads.test(rel)) && (req.method !== 'POST' || !writes.test(rel))) unexpected.push(rel)
    }
  }
  await cdp('Page.enable'); await cdp('Runtime.enable')
  await cdp('Network.enable')
  await cdp('Network.setBlockedURLs', { urls: ['http://*', 'https://*.ts.net/*', 'https://*.com/*', 'https://*.invalid/*'] })
  await size(1366, 768)
  await cdp('Page.navigate', { url: target })
  await until(() => js("!!document.querySelector('#login')"), 'TLS login form')
  await js("document.querySelector('#code').value=" + JSON.stringify(code) + ";document.querySelector('#login').requestSubmit()")
  await until(() => js("document.querySelector('.deck h3')?.textContent==='True fixture track' && document.querySelector('#output')?.dataset.on==='true'"), 'real deck and DMX indicator')
  await until(() => js("document.querySelector('.deck .cover')?.dataset.art==='true' && document.querySelectorAll('.wave canvas[data-kind=native-overview]').length===2"), 'actual artwork and independently bound native A/B bins')
  const drawProof = await js(`[...document.querySelectorAll('.wave canvas')].map(c=>{
    const w=c.width,h=c.height,{data}=c.getContext('2d').getImageData(0,0,w,h)
    const colors={'82,138,244':0,'69,200,143':0,'214,245,231':0}
    let tail=0, cursor=-1
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const i=(y*w+x)*4
      const rgb=[data[i],data[i+1],data[i+2]].join(',')
      if(data[i+3]===0)continue
      if(colors[rgb]!==undefined)colors[rgb]++
      if(rgb==='255,255,255')cursor=x
      else if(x>w*.50+2)tail++
    }
    return {w,tail,cursor,paint:Object.values(colors)}
  })`)
  for (const deck of drawProof) assert(deck.w > 100 && deck.paint.every(n => n > 100), 'every analysis band must paint in its own color')
  assert.equal(drawProof[0].cursor, 0, 'explicit zero is the first pixel, not missing or centered')
  assert.equal(drawProof[1].tail, 0, 'right-hand track has no fake amplitudes past its measured extent')
  assert(Math.abs(drawProof[1].cursor - drawProof[1].w*1500/1999) < 2, 'playhead uses true track duration, not truncated analysis')
  await until(() => js("document.querySelector('#take-fixture')?.disabled===false"), 'authorized fixture')
  await js("document.querySelector('#take-fixture').click()")
  await until(() => js("document.querySelector('#fixture-controls')?.hidden===false"), 'owned fixture controls')
  assert(await js("!document.querySelector('input[aria-label=\"pan\"]') && !document.querySelector('#start-output')"))
  await js("const red=document.querySelector('input[aria-label=\"Красный\"]');red.value='73';red.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('#fixture-controls').requestSubmit()")
  await until(() => js("document.querySelector('input[aria-label=\"Красный\"]')?.value==='73' && document.querySelector('#fixture-controls button')?.disabled===true"), 'one explicit color operation')
  await size(375, 667)
  assert(await js('document.documentElement.scrollWidth<=innerWidth'))
  await until(() => js("document.querySelector('#release-fixture')?.disabled===false"), 'release ready')
  await js("document.querySelector('#release-fixture').click()")
  await until(() => js("document.querySelector('#fixture-controls')?.hidden===true"), 'return to music')
  assert.deepEqual(problems, [])
  assert.deepEqual(unexpected, [])
  console.log('PASS: authenticated TLS fixture UI, 1366/375, artwork/native sub-Hz RGB overview, measured tail and absolute cursor, scoped fixture RGB; no audio or real network.')
} finally {
  if (browserEndpoint) await new Promise(ok => {
    const browser = new WebSocket(browserEndpoint)
    const done = () => { clearTimeout(timeout); browser.close(); ok() }
    const timeout = setTimeout(done, 2000)
    browser.onopen = () => browser.send(JSON.stringify({id:1,method:'Browser.close',params:{}}))
    browser.onmessage = done; browser.onerror = done; browser.onclose = done
  })
  ws?.close()
  if (chrome.exitCode === null && chrome.signalCode === null) chrome.kill()
  await Promise.race([closed, wait(1400)])
  const safe = await fs.realpath(profile).catch(() => '')
  if (safe && path.dirname(safe) === tmp && path.basename(safe).startsWith('ozl-operator-e2e-')) {
    await fs.rm(safe, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 })
  }
}
