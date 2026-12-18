import assert from 'node:assert/strict'
import { createHash,randomBytes } from 'node:crypto'
import { createRequire } from 'node:module'
import { mkdir,mkdtemp,readFile,writeFile } from 'node:fs/promises'
import { request } from 'node:http'
import { join,resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const [studio,legacyStudio,fixtures]=process.argv.slice(2)
for(const x of [studio,legacyStudio])assert.match(x,/^http:\/\/127\.0\.0\.1:[1-9]\d{3,4}$/)
const env=name=>{const value=process.env[name];assert.ok(value,'missing '+name);return value}
const exactSite=env('OZL_COVER_SITE_R18_1')
const {startNY27}=await import(pathToFileURL(join(exactSite,'source/server/index.js')))
const {createNowPlaying}=await import(pathToFileURL(join(exactSite,'source/server/nowPlaying.js')))
const {chromium}=createRequire(import.meta.url)(env('NY27_PLAYWRIGHT_MODULE'))
const index=await readFile(join(exactSite,'dist-r18.1/index.html'))
const sha=b=>createHash('sha256').update(b).digest('hex')
assert.equal(sha(index),'395698fb254f924c068f6692cd28ad79599cee00d5171e16e871b2310d9df150')
const sourceV22=env('OZL_COVER_LEGACY_FIXTURES')
const token=randomBytes(32).toString('base64url')
const work=await mkdtemp(join(fixtures,'test-data-'))
const proof=resolve(env('OZL_COVER_PARITY_PROOF'))
await mkdir(proof,{recursive:true})
const app=await startNY27({port:0,dataDir:work,distDir:join(exactSite,'dist-r18.1'),
  streamEnv:{NY27_STREAM_PROVIDER:'mediamtx'},
  streamStatus:async()=>({status:'live',player:{type:'hls',src:'/live/ny27/index.m3u8'}}),
  nowPlaying:createNowPlaying({authorizePublisher:(_req,value)=>value===token}),
})
const edge=await chromium.launch({headless:true,executablePath:env('NY27_CHROME_PATH'),
  args:['--disable-background-networking','--disable-extensions','--mute-audio','--disable-features=msEdgeSidebarV2']})
const dual=['6A','10A']
const data={}
for(const key of [...dual,'neutral','real'])data[key]=await readFile(join(fixtures,key+'.jpg'))
const originalPNG=await readFile(join(fixtures,'reference.png'))
const old={}
for(const key of dual)old[key]=await readFile(join(sourceV22,key+'.jpg'))
const observed=[]
const report={legacyMismatch:null,samples:[],realPNG:sha(originalPNG),staleCleared:false,retitleStable:false}
async function submit(entries) {
  const body=Buffer.from(JSON.stringify({decks:entries.map(({deck,title,artist,bytes,kind})=>({
    deck,title,artist,coverKind:kind,coverJpeg:bytes.toString('base64')
  }))}))
  const status=await new Promise((ok,no)=>{
    const req=request(app.address+'/api/internal/now-playing',{method:'PUT',headers:{
      Authorization:'Bearer '+token,'Content-Type':'application/json','Content-Length':body.length
    }},res=>{res.resume();res.on('end',()=>ok(res.statusCode))})
    req.on('error',no);req.end(body)
  })
  assert.equal(status,204)
}
async function open(origin,width,path) {
  const ctx=await edge.newContext({viewport:{width,height:860},isMobile:width<=540,hasTouch:width<=540,
    deviceScaleFactor:1,locale:'ru-RU',reducedMotion:'reduce'})
  const row={origin,width,external:[],mutations:[],errors:[],assets:[]}
  observed.push(row)
  await ctx.route('**/*',r=>{
    const req=r.request(),u=new URL(req.url())
    if(u.protocol==='blob:' && u.origin===origin)return r.continue()
    if(u.origin!==origin){row.external.push(u.origin);return r.abort()}
    if(req.method()!=='GET'){row.mutations.push(req.method());return r.abort()}
    if(u.pathname.startsWith('/api/engine-media/cover-v1/'))row.assets.push(u.pathname)
    return r.continue()
  })
  const page=await ctx.newPage()
  page.on('pageerror',r=>row.errors.push(String(r)))
  await page.goto(origin+path,{waitUntil:'domcontentloaded'})
  if(origin!==app.address){
    await page.locator('button[aria-label="Engine OS"]').click()
  }
  return {ctx,page,row}
}
const imageOn=(page,deck)=>page.locator('.eos__deck[data-deck="'+deck+'"] img.eos__deck-cover')
const bakedOn=(page,deck)=>page.locator('.eos__deck[data-deck="'+deck+'"] [data-generated-cover]')
async function info(locator) {
  return locator.evaluate(async el=>{
    await el.decode()
    const r=el.getBoundingClientRect(),c=document.createElement('canvas')
    c.width=c.height=40
    const ctx=c.getContext('2d',{willReadFrequently:true})
    ctx.drawImage(el,0,0,40,40)
    const raw=Array.from(ctx.getImageData(0,0,40,40).data)
    const bytes=Array.from(new Uint8Array(await (await fetch(el.src)).arrayBuffer()))
    return {src:el.getAttribute('src'),h:r.height,w:r.width,n:el.naturalWidth,raw,bytes}
  })
}
const entries=(table,real=false)=>dual.map((key,i)=>({
  deck:i+1,title:i?'Website Title Two':'Different Website Title',artist:'Fixture artist',
  bytes:real&&i===0?data.real:table[key],kind:real&&i===0?'real':'generated'
}))
const phase=async name=>assert.equal((await fetch(studio+'/__qa_cover/'+name,{redirect:'error'})).status,204)
let oldClient,oldSite,product,site,product2,site2
try {
  await submit(entries(old))
  oldClient=await open(legacyStudio,1366,'/')
  oldSite=await open(app.address,1366,'/')
  await bakedOn(oldClient.page,2).waitFor()
  await oldSite.page.locator('.now-playing__art img').nth(1).waitFor()
  for(const [i,key] of dual.entries()){
    const previous=await bakedOn(oldClient.page,i+1).evaluate(el=>({
      tag:el.tagName,mode:el.dataset.generatedCover,background:getComputedStyle(el).backgroundImage,
      pattern:getComputedStyle(el,'::after').backgroundImage,
    }))
    assert.equal(previous.tag,'SPAN');assert.equal(previous.mode,key)
    assert.match(previous.background,/gradient/)
    assert.match(previous.pattern,/repeating/)
    const cover=await info(oldSite.page.locator('.now-playing__art img').nth(i))
    assert.equal(sha(Buffer.from(cover.bytes)),sha(old[key]))
    assert.notEqual(sha(old[key]),sha(data[key]))
  }
  report.legacyMismatch='Actual .22 Engine renders a CSS span and old external JPEG differs for 6A and 10A.'
  await oldClient.page.screenshot({path:join(proof,'before-studio-1366.png'),animations:'disabled'})
  await oldSite.page.locator('.now-playing').screenshot({path:join(proof,'before-ny27.jpeg.png'),animations:'disabled'})
  await Promise.all([oldClient.ctx.close(),oldSite.ctx.close()])
  oldClient=oldSite=null

  await submit(entries(data))
  product=await open(studio,1366,'/')
  site=await open(app.address,1366,'/')
  product2=await open(studio,375,'/')
  site2=await open(app.address,375,'/stream')
  for(const [left,right] of [[product,site],[product2,site2]]){
    for(const [i,key] of dual.entries()){
      await bakedOn(left.page,i+1).waitFor()
      await right.page.locator('.now-playing__art img').nth(i).waitFor()
      const a=await info(imageOn(left.page,i+1)), b=await info(right.page.locator('.now-playing__art img').nth(i))
      assert.equal(a.src,'/api/engine-media/cover-v1/'+key+'.jpg')
      assert.deepEqual(a.raw,b.raw,key+' must decode to identical 40px pixels across both surfaces')
      assert.equal(sha(Buffer.from(a.bytes)),sha(data[key]))
      assert.equal(sha(Buffer.from(b.bytes)),sha(data[key]))
      assert.equal(a.n,b.n)
      assert.equal(b.w,40);assert.equal(b.h,40)
      assert.equal(a.w,a.h);assert.ok(a.w===36||a.w===30)
      report.samples.push({key,width:left.row.width,sha:sha(data[key]),pixels40:sha(Buffer.from(a.raw))})
    }
    const color=await left.page.locator('.eos__deck[data-deck="2"] .eos__meta-key').evaluate(e=>getComputedStyle(e).color)
    assert.equal(color,'rgb(127, 203, 255)')
    await left.page.screenshot({path:join(proof,'studio-'+left.row.width+'.png'),animations:'disabled'})
    await right.page.locator('.now-playing').screenshot({path:join(proof,'ny27-'+right.row.width+'.png'),animations:'disabled'})
  }
  for(const left of [product,product2]){
    await left.page.evaluate(()=>{
      window.__coverRef=document.querySelector('.eos__deck[data-deck="1"] [data-generated-cover]')
    })
  }
  const requestCounts=[product.row.assets.length,product2.row.assets.length]
  await phase('retitle')
  for(const left of [product,product2]){
    await left.page.waitForFunction(()=>document.querySelector('.eos__deck[data-deck="1"] .eos__track-title')?.textContent?.includes('different local title')||
      document.querySelector('.eos__deck[data-deck="1"]')?.textContent?.includes('different local title'))
    assert.equal(await left.page.evaluate(()=>window.__coverRef===document.querySelector('.eos__deck[data-deck="1"] [data-generated-cover]')),true)
  }
  assert.deepEqual([product.row.assets.length,product2.row.assets.length],requestCounts,'title/status updates must not request art again')
  report.retitleStable=true
  await Promise.all([product2.ctx.close(),site2.ctx.close()]);product2=site2=null

  await phase('real')
  await product.page.waitForFunction(()=>document.querySelector('.eos__deck[data-deck="1"] img.eos__deck-cover')?.src.startsWith('blob:'))
  const real=await info(imageOn(product.page,1))
  assert.equal(sha(Buffer.from(real.bytes)),sha(originalPNG))
  assert.equal(await bakedOn(product.page,1).count(),0)
  await submit(entries(data,true));await site.page.reload({waitUntil:'domcontentloaded'})
  await site.page.locator('.now-playing__art img').first().waitFor()
  const websiteReal=await info(site.page.locator('.now-playing__art img').first())
  assert.equal(sha(Buffer.from(websiteReal.bytes)),sha(data.real))
  assert.equal(await site.page.locator('.now-playing__art img').first().getAttribute('alt'),'')
  const cap=await fetch(app.address+websiteReal.src)
  assert.equal(cap.headers.get('Content-Type'),'image/jpeg')
  report.realJPEG=sha(data.real)

  await phase('unknown')
  await product.page.waitForFunction(()=>document.querySelector('.eos__deck[data-deck="1"] [data-generated-cover]')?.getAttribute('data-generated-cover')==='neutral')
  const neutral=await info(imageOn(product.page,1))
  assert.equal(sha(Buffer.from(neutral.bytes)),sha(data.neutral))
  await phase('empty')
  await product.page.waitForFunction(()=>!document.querySelector('.eos__deck[data-deck="1"] [data-generated-cover]')&&!document.querySelector('.eos__deck[data-deck="2"] [data-generated-cover]'))
  report.staleCleared=true
  for(const row of observed){assert.deepEqual(row.external,[]);assert.deepEqual(row.mutations,[]);assert.deepEqual(row.errors,[])}
  await writeFile(join(proof,'cover-parity-proof.json'),JSON.stringify(report,null,2)+'\n')
  console.log(JSON.stringify(report))
} finally {
  for(const client of [oldClient,oldSite,product,site,product2,site2])if(client)await client.ctx.close()
  await edge.close()
  await app.close()
}
