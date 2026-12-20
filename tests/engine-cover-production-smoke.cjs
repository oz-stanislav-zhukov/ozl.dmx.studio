'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { deflateSync } = require('node:zlib');
const { chromium } = require(process.env.QA_PW);
const [dist,scenario='after'] = process.argv.slice(2);
const origin='http://studio-cover-audit.invalid';
const keys=[['10A','10B'],['8A','5B'],['2A','5A'],['3A','3B']];
const dyes=['#d5524f','#1d9366'];
let tracks=keys[0], stage='plain', revision=1, requests=0, paints=0, unblock;
const releaseArt=new Promise(r=>{unblock=r});
function crc32(b) {
  let n=0xffffffff;
  for(const x of b){
    n^=x;
    for(let i=0;i<8;i++) n=(n>>>1)^((n&1)?0xedb88320:0);
  }
  return (n^0xffffffff)>>>0;
}
function chunk(t,bytes) {
  const body=Buffer.concat([Buffer.from(t),bytes]), size=Buffer.alloc(4), crc=Buffer.alloc(4);
  size.writeUInt32BE(bytes.length); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([size,body,crc]);
}
const png=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',Buffer.from([0,0,0,1,0,0,0,1,8,2,0,0,0])),
  chunk('IDAT',deflateSync(Buffer.from([0,51,162,77]))),chunk('IEND',Buffer.alloc(0))]);
function status(){
  requests++;
  const decks=[1,2].map(deck=>({deck,source:'local',sourceId:'local:'+deck,playing:false,cue:false,
    stale:false,at:Date.now(),observedAgeMs:0,positionMs:9000,bpm:126}));
  const media=decks.map(({deck,sourceId})=>({deck,sourceId,generation:'test_'+revision+'_'+deck,
    ageMs:0,title:'Preview tune '+revision+' / '+deck,artist:'Mock artist',key:tracks[deck-1],
    artwork:deck===1&&stage==='artwork',waveform:false,durationMs:160000,deckColor:dyes[deck-1]}));
  return {config:{bpm:126,outputs:[],patch:[],customProfiles:{}},running:false,
    decksAgeMs:0,deckError:'',decks,deckMediaV1:{decks:media}};
}
async function run(){
  const mut=[],outs=[],errors=[];
  const browser=await chromium.launch({headless:true,executablePath:process.env.QA_EDGE,args:[
    '--disable-background-networking','--disable-component-update','--disable-sync','--no-proxy-server',
    '--dns-prefetch-disable','--host-resolver-rules=MAP * ~NOTFOUND','--disable-quic','--disable-features=MediaRouter'
  ]});
  try{
    const ctx=await browser.newContext({viewport:{width:1240,height:760},serviceWorkers:'block'});
    await ctx.routeWebSocket('**/*',ws=>{outs.push('websocket blocked');ws.close();});
    await ctx.route('**/*',async route=>{
      const req=route.request(), url=new URL(req.url()), p=url.pathname;
      if(req.method()!=='GET'){mut.push([req.method(),p]);return route.abort();}
      if(url.origin!==origin){outs.push(url.origin);return route.abort();}
      const json=(q,status=200)=>route.fulfill({status,json:q});
      if(p==='/api/status')return json(status());
      if(p==='/api/info')return json({version:'mock-only'});
      if(p==='/api/profiles')return json([]);
      if(/^\/api\/engine-media\/1\/test_\d+_1\/artwork$/.test(p)){
        paints++;await releaseArt;
        return route.fulfill({contentType:'image/png',body:png});
      }
      if(p==='/'||(/^\/assets\/[\w.-]+$/.test(p))){
        const f=p==='/'?'index.html':p.slice(1);
        const mime={'.html':'text/html','.js':'application/javascript','.css':'text/css','.woff':'font/woff','.woff2':'font/woff2'};
        return route.fulfill({path:path.join(dist,f),contentType:mime[path.extname(f)]});
      }
      return json({},404);
    });
    const page=await ctx.newPage();
    page.on('pageerror',e=>errors.push(String(e)));
    await page.goto(origin,{waitUntil:'domcontentloaded'});
    await page.getByRole('button',{name:'Engine OS',exact:true}).click({timeout:9000});
    const pane=page.locator('[data-testid="engine-os"]');
    const deck=i=>pane.locator('.eos__deck[data-deck="'+i+'"]');
    const detail=i=>deck(i).evaluate(e=>{
      const b=e.querySelector('.eos__meta-key'),art=e.querySelector('.eos__cover-slot .eos__deck-cover');
      return {text:b?.textContent?.trim(),ink:b?.style.getPropertyValue('--eos-key-ink'),painted:b&&getComputedStyle(b).color,
        key:art?.getAttribute('data-generated-cover'),
        light:art?.style.getPropertyValue('--cover-light'),middle:art?.style.getPropertyValue('--cover-color'),
        shade:art?.style.getPropertyValue('--cover-shade'),pattern:art&&getComputedStyle(art,'::after').backgroundImage,
        bg:art&&getComputedStyle(art).backgroundImage,source:art?.getAttribute('src'),
        hasImg:art instanceof HTMLImageElement&&art.complete&&art.naturalWidth===1,
        deckColor:e.style.getPropertyValue('--eos-observed-deck-color'),
        coverBusy:e.querySelector('.eos__cover-slot')?.getAttribute('aria-busy'),
      };
    });
    async function waitUntil(fn, why){
      for(const end=Date.now()+7500;Date.now()<end;){
        if(await fn())return;
        await new Promise(r=>setTimeout(r,50));
      }
      throw Error(why);
    }
    const waitKeys=()=>waitUntil(async()=> (await detail(1)).text===tracks[0] && (await detail(2)).text===tracks[1],
      'mock tones did not reach both decks');
    await waitKeys();
    if(scenario==='before'){
      const a=await detail(1), b=await detail(2);
      assert.match(a.middle,/^hsl\(250 /);assert.match(b.middle,/^hsl\(250 /);
      assert.notEqual(a.ink,a.light);assert.notEqual(b.ink,b.light);
      assert.deepEqual(mut,[]);console.log('BEFORE: 10A and 10B generated swatches are violet (both HSL 250) even though badge inks differ.');return;
    }
    const exact={
      '10A':'#7fcbff','10B':'#8ba8ff','8A':'#cbadf4','5B':'#ff9a55',
      '2A':'#63dccb','5A':'#ffbb92','3A':'#b6e85c','3B':'#9ae754',
    };
    for(const pair of keys){
      tracks=pair;revision++;
      await waitKeys();
      const swatches=[await detail(1),await detail(2)];
      for(let i=0;i<2;i++){
        const s=swatches[i], key=tracks[i];
        assert.equal(s.text,key);
        assert.equal(s.key,key);
        assert.equal(s.ink,exact[key]);assert.equal(s.light,s.ink);
        assert.notEqual(s.ink,dyes[i]);
        assert.equal(s.deckColor,dyes[i]);
        assert.match(s.painted,/^rgb/);assert.match(s.bg,/linear-gradient/);
        assert.ok(s.middle!==s.shade);
        assert.match(s.pattern,key.endsWith('A') ? /radial-gradient/ : /linear-gradient/);
      }
      assert.notEqual(swatches[0].middle,swatches[1].middle);
    }
    tracks=['C minor','11B'];revision++;
    await waitKeys();
    const neutral=await detail(1);
    assert.equal(neutral.key,'neutral');assert.equal(neutral.ink,'');assert.equal(neutral.light,'hsl(218 14% 65%)');
    assert.match(neutral.pattern,/radial-gradient/);
    assert.equal((await detail(2)).light,'hsl(219 94% 69%)');
    await page.setViewportSize({width:375,height:760});
    assert.ok(await deck(1).isVisible());assert.ok(await deck(2).isVisible());
    tracks=['10A','5B'];stage='artwork';revision++;
    await waitUntil(async()=>paints>0,'never requested synthetic cover');
    await waitUntil(async()=> (await detail(1)).coverBusy==='true','artwork skeleton skipped');
    const pending=await detail(1);
    assert.equal(pending.key,null);unblock();
    await waitUntil(async()=> (await detail(1)).hasImg,'real image stand-in never won over generated cover');
    const real=await detail(1),other=await detail(2);
    assert.equal(real.key,null);assert.equal(real.light,'');assert.match(real.source,/^blob:/);
    assert.equal(real.ink,exact['10A']);assert.equal(real.deckColor,dyes[0]);
    assert.equal(other.light,exact['5B']);assert.equal(other.deckColor,dyes[1]);
    assert.ok(requests>3);assert.deepEqual(mut,[]);assert.deepEqual(outs,[]);assert.deepEqual(errors,[]);
    console.log('AFTER: real published UI entry, 8 known swatches in both positions over time; badge/shared light, full gradient, patterns, neutral/fallback, successful art and skeleton, deck stripe unaffected. Viewports 1240/375px, 0 writes.');
  }finally{await browser.close();}
}
run().catch(err=>{console.error(err.stack);process.exitCode=1;});
