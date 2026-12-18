'use strict'
const { chromium } = require(process.env.QA_PW);
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');

const [dist, profiles, mode = 'baseline'] = process.argv.slice(2);
const safeBase = 'http://studio-qa-c1.invalid';
const loadProfile = name => fs.readFile(path.join(profiles, name), 'utf8').then(JSON.parse);
const nice = ch => String(ch).padStart(3, '0');
const test = async () => {
  const [spider, head] = await Promise.all([loadProfile('mini-spider-show-15ch.json'), loadProfile('bekboes-dw-8bll-18ch.json')]);
  const fixtures = [spider, head].map((p,i) => ({ universe:1, address:i ? 16 : 1, profile:p.name }));
  const patch = fixtures.map(f => ({...f, motionEnabled:false}));
  const map = Object.fromEntries([spider, head].map(p => [p.name, p]));
  const fixtureLabels = Object.fromEntries([spider, head].map(p => [p.name,p.channels.map(c => c.source)]));
  const opaque = n => n.repeat(32);
  const output = Array(512).fill(0);
  output[0] = 122; output[1] = 138; output[2] = 100; output[4] = 84;
  output[15] = 116; output[16] = 137; output[19] = 118; output[20] = 141; output[21] = 101; output[23] = 104;
  let epoch = 'test_epoch_a', running = mode === 'baseline-live' || mode === 'legacy-ui', connected = true, modern = mode === 'candidate';
  let doStart = false, doStop = false, liveIntent = false, configExpected = false, statusCount = 0, lostReadback = false, autoAdvertised = false;
  const owners = new Map();
  const autoSelected = new Set();
  const sourceBindings = new Map();
  const scopedSourceWrites = [];
  const sourceFixture = key => fixtures.find(f => f.address === Number(key.split(':')[0]));
  const sourceField = key => key.split(':')[1];
  const calls = [], errors = [], unexpected = [];
  const profileCaps = {'capabilities': {fixtureManual:1, customProfiles:1}};
  function config() {
    return {bpm:120, effect:'Static', outputs:[{protocol:'artnet',universe:1,host:'qa-sink.invalid'}],
      patch,customProfiles:map,smokeArmed:false,showStyle:'balanced',musicMode:'hybrid',
      studioAuto:true,width:16000,height:16000,
      manualChannelAudioBindings:[...sourceBindings].map(([key,source])=>({fixture:sourceFixture(key),field:sourceField(key),source}))}
  }
  function status() {
    statusCount++;
    const report = fixtures.map((f,i) => {
      const at = f.address-1, held = owners.has(f.address);
      const ranges = {pan:{min:82,max:i?184:200},tilt:{min:88,max:197},intensity:{min:0,max:180}};
      const values = {pan:output[at],tilt:output[at+1],intensity:output[at+(i ? 6 : 2)]};
      if (i) {
        ranges.red = {min:0,max:255}; values.red = output[at+8];
      } else {
        ranges.led1 = {min:0,max:255}; values.led1 = output[at+4];
      }
      const extra = modern ? {devicePosition:{capture:running,active:held,ready:running&&held,
        ranges:{
          pan:{min:ranges.pan.min+2,max:ranges.pan.max-2},
          tilt:{min:ranges.tilt.min+2,max:ranges.tilt.max-2},
        }}, ...(autoAdvertised ? {autoHead:{eligible:running,enabled:autoSelected.has(f.address)}} : {})} : {};
      return { ...extra, id:'1:'+f.address, fixture:f, mode:held?'manual':'music', values, ranges, transitioning:false,
        audio:Object.fromEntries([...sourceBindings].filter(([key])=>sourceFixture(key)===f)
          .map(([key,source])=>[sourceField(key),{source,phase:'tracking'}])),
        allowed:{capture:!held, release:held, write:held,motion:true},
        ...(held?{leaseOwnerId:opaque(i?'c':'a'),remainingMs:18000}:{})};
    });
    const frames = {'1':lostReadback ? output.slice(0,3) : output};
    return {config:config(),...profileCaps,patchRevision:epoch,running,frames,profiles:fixtureLabels,
      studioAutoV1:{enabled:true},fixtureManualV1:{isolatedLightBytes:true,manualChannelAudio:1,...(modern ? {manualDevicePosition:1,directHeadManual:1,manualAudioSourceCommit:1,...(autoAdvertised ? {directHeadAuto:1} : {})} : {}), fixtures:report}};
  }
  const browser = await chromium.launch({headless:true,executablePath:process.env.QA_EDGE,args:[
    '--disable-background-networking','--disable-component-update','--disable-sync','--no-proxy-server',
    '--dns-prefetch-disable','--host-resolver-rules=MAP * ~NOTFOUND','--disable-quic','--disable-features=MediaRouter'
  ]});
  let ctx;
  try {
    ctx = await browser.newContext({viewport:{width:1320,height:900}, serviceWorkers:'block'});
    const mime = {'.html':'text/html','.js':'application/javascript','.css':'text/css','.woff':'font/woff','.woff2':'font/woff2'};
    await ctx.route('**/*', async route => {
      const req = route.request(), url = new URL(req.url()), p = url.pathname, method = req.method();
      const json = (v,status=200) => route.fulfill({status,json:v});
      if (url.origin !== safeBase) {
        if (method !== 'GET') unexpected.push({kind:'blocked external mutation',method});
        return route.abort();
      }
      if (method==='GET' && p === '/api/status') return connected ? json(status()) : json({error:'offline mock'},503);
      if (method==='GET' && p === '/api/profiles') return json([spider,head]);
      if (method==='GET' && p === '/api/info') return json({version:'0.6.19',sshHost:'never-contact.invalid'});
      if (method==='POST' && p === '/api/action') {
        const raw = req.postDataJSON(); calls.push(raw);
        if (raw.action==='start' && doStart) {
          if (Object.keys(raw).length!==1) unexpected.push('nonempty start payload');
          running=true; doStart=false; return json(status());
        }
        if (raw.action==='stop' && doStop) {
          if (Object.keys(raw).length!==1) unexpected.push('nonempty stop payload');
          running=false; doStop=false; owners.clear(); return json(status());
        }
        if (raw.action==='configure' && configExpected) {
          configExpected=false; return json(status());
        }
        const index = fixtures.findIndex(f => f.address === raw.fixture?.address && f.profile===raw.fixture?.profile && f.universe===raw.fixture?.universe);
        if (liveIntent && running && raw.action==='fixture-manual-source' && raw.patchRevision===epoch && index>=0) {
          const f=fixtures[index], key=f.address+':'+raw.field;
          if (!owners.has(f.address) || raw.leaseToken!==opaque(index?'d':'b') ||
              !['red','led1'].includes(raw.field) || raw.before!==(sourceBindings.get(key)||'manual')) {
            unexpected.push('invalid scoped automatic-light source'); return json({error:'guard'},409);
          }
          if(raw.source==='manual')sourceBindings.delete(key);else sourceBindings.set(key,raw.source);
          scopedSourceWrites.push(raw);
          return json({applied:true,patchRevision:epoch,fixture:f,leaseOwnerId:opaque(index?'c':'a'),field:raw.field,source:raw.source});
        }
        if (!liveIntent || !running || raw.action!=='fixture-manual' || raw.patchRevision!==epoch || index<0) {
          unexpected.push({action:raw.action,op:raw.op}); return json({error:'unexpected mock command'},400);
        }
        const f=fixtures[index], id=f.address, leaseToken=opaque(index?'d':'b');
        const ack={applied:true,patchRevision:epoch,fixture:f,mode:'manual',leaseOwnerId:opaque(index?'c':'a'),leaseMs:20000};
        if (raw.op==='takeover' && !raw.leaseToken && !owners.has(id)) {
          owners.set(id,true); return json({...ack,leaseToken});
        }
        if (raw.op==='auto' && autoAdvertised && (owners.has(id) ? raw.leaseToken===leaseToken : !raw.leaseToken)) {
          autoSelected.add(id); owners.delete(id); return json({applied:true,patchRevision:epoch,fixture:f,mode:'music'});
        }
        if (!owners.has(id)||raw.leaseToken!==leaseToken) return json({error:'invalid mock lease'},403);
        if (raw.op==='release') {
          owners.delete(id); return json({applied:true,patchRevision:epoch,fixture:f,mode:'music'});
        }
        if (raw.op==='update' && raw.values && typeof raw.values==='object') {
          const entries=Object.entries(raw.values);
          if (modern && entries.length > 0 && (entries.length!==1 || !raw.deviceTarget ||
              raw.deviceTarget.from!==output[id-1+(entries[0][0]==='tilt'?1:0)])) {
            unexpected.push('fresh mock head coordinate missing'); return json({error:'bad mock expected byte'},400);
          }
          for (const [key,n] of entries) {
            if ((key!=='pan' && key!=='tilt') || !Number.isInteger(n)||n<88||n>197) {
              unexpected.push('unexpected axis or value in mock control'); return json({error:'unsafe mock command'},400);
            }
            output[id-1+(key==='tilt'?1:0)]=n;
          }
          return json(ack);
        }
        unexpected.push({action:raw.action,op:raw.op}); return json({error:'unknown mock command'},404);
      }
      if (method==='GET'&&(p==='/'||/^\/assets\/[\w./-]+$/.test(p))&&!p.includes('..')) {
        const file = p==='/' ? 'index.html' : p.slice(1);
        return route.fulfill({path:path.join(dist,file),contentType:mime[path.extname(file)]});
      }
      if (method !== 'GET') unexpected.push({method,p});
      return json({error:'no mocked endpoint'},404);
    });
    await ctx.routeWebSocket('**/*', sock => { unexpected.push({kind:'blocked websocket'}); sock.close(); });
    await ctx.addInitScript(() => {
      window.__dmxQAStorage=[];
      for(const op of ['setItem','removeItem','clear']){
        const original=Storage.prototype[op];
        Storage.prototype[op]=function(...args){
          window.__dmxQAStorage.push([op,...args]);
          return Reflect.apply(original,this,args);
        };
      }
    });
    const page=await ctx.newPage();
    page.on('pageerror',e=>errors.push(String(e)));
    const panel=page.locator('.manual-fixtures');
    const pr=panel.locator('[data-dmx-preview]');
    const row=ch=>panel.locator('[data-address="'+ch+'"]');
    const num=ch=>row(ch).locator('input[type="number"]');
    const knob=ch=>row(ch).locator('input[type="range"]');
    const out=ch=>row(ch).locator('output');
    const locks=ch=>row(ch).locator('.manual-channel-bank__locked');
    const railManual=page.getByRole('button',{name:'Ручной DMX',exact:true});
    const choose=idx=>panel.locator('.manual-fixtures__item').nth(idx).click();
    const check = async (fn,message,limit=5500) => {
      const start=Date.now();
      do {
        if(await fn())return;
        await new Promise(r=>setTimeout(r,55));
      } while(Date.now()-start<limit);
      throw Error(message);
    };
    const present=ch=>row(ch).waitFor({state:'visible',timeout:7000});
    const isNum=async ch=>await num(ch).count()===1 && await num(ch).isEnabled();
    const change=async (ch, value) => {
      await num(ch).fill(String(value));
      await num(ch).press('Enter');
      await check(async()=> (await num(ch).inputValue())===String(value),'local number did not remain at '+nice(ch));
    };
    const previewClean=async(ch,value)=>check(async()=>await isNum(ch)&& await num(ch).inputValue()===String(value),'preview not reset to observed initial value at '+ch);
    const releaseOp = ()=>panel.locator('[data-op="release"]');
    const captureOp = ()=>panel.locator('[data-op="takeover"]');
    const checkLiveSafety=async(list)=> {
      for(const addr of list) {
        assert.ok(!(await isNum(addr)), 'Unsafe live number enabled on '+nice(addr));
        assert.ok(await knob(addr).count()===0 || await knob(addr).isDisabled(),'Unsafe live slider enabled on '+nice(addr));
      }
    };
    await page.goto(safeBase, {waitUntil:'domcontentloaded'});
    await railManual.click({timeout:9000});
    await present(1);
    if (mode==='baseline-preview') {
      const count=await panel.locator('input[type="number"]:enabled').count();
      const locked=[];
      for(const ch of [1,2,4,13,14,15]) {if(await locks(ch).count())locked.push(nice(ch));}
      console.log('SEALED 0.6.19 stopped: '+count+'/15 editable; original lock labels at '+locked.join(',')+'; simulated writes='+calls.length);
      assert.equal(count,0);
      assert.deepEqual(locked,['001','002','004','013','014','015']);
      assert.equal(calls.length,0);
      assert.deepEqual(errors,[]);
      return;
    }
    if (mode==='baseline-live'||mode==='legacy-ui') {
      assert.ok(!(await isNum(1)),'baseline unexpectedly offers Spider motor control');
      liveIntent=true;
      await captureOp().click({timeout:6000});
      await check(async()=>await panel.locator('[data-owner="manual-self"]').count()===1,'fixture ownership not captured in baseline');
      assert.ok(!(await isNum(1)) && !(await isNum(2)),'baseline already allows ordinary Spider axes');
      console.log(mode+' real frontend: Manual acquired using old mock helper; unsupported Spider axes not exposed');
      assert.deepEqual(unexpected,[]); assert.deepEqual(errors,[]);
      return;
    }
    await check(async()=>await panel.locator('input[type="number"]:enabled').count()===15,'stopped Spider did not expose exactly 15 editable preview sliders');
    await pr.waitFor({state:'visible',timeout:5000});
    assert.match(await pr.innerText(), /на приборы не отправляется|nothing is sent/i);
    const rInput=pr.locator('[data-preview-slot="1"] input[type="number"]');
    if (mode==='preview-race') {
      await rInput.fill('63');
      const beforeWait=await rInput.inputValue();
      const prevStatus=statusCount;
      await check(()=>statusCount>=prevStatus+3,'fake polls absent');
      const afterWait=await rInput.inputValue();
      console.log('Preview pending number before/after three ordinary GET polls:',beforeWait,afterWait);
      assert.equal(beforeWait,'63','number not typed into simulated row');
      assert.equal(afterWait,'63','poll rewrote pending local number');
      await rInput.press('Enter');
      await check(async()=>await rInput.inputValue()==='63','edited value not kept on Enter');
      assert.deepEqual(calls,[]);return;
    }
    await page.setViewportSize({width:375,height:790});
    const over=await pr.locator('[data-preview-slot]').evaluateAll(rows=>rows.some(row=>[...row.querySelectorAll('input')].some(el=>{
      const rect=el.getBoundingClientRect(); return rect.left<-1 || rect.right>window.innerWidth+1;
    })));
    assert.ok(!over,'Preview cut off a number/fader on 375px');
    await page.setViewportSize({width:1320,height:900});
    const storedBefore=await page.evaluate(()=>JSON.stringify([Object.entries(localStorage),Object.entries(sessionStorage)]));
    const storesBefore=await page.evaluate(()=>window.__dmxQAStorage.length);
    // Deliberately use distinctive test numbers; nothing is sent to equipment.
    const drafts = [63,64,65,66,67,68,69,70,71,72,73,74,75,76,77];
    for(let i=0;i<drafts.length;i++) await change(i+1,drafts[i]);
    const mark=statusCount;
    await check(()=>statusCount>mark+1,'two fake polling frames did not arrive');
    for(let i=0;i<drafts.length;i++) assert.equal(await num(i+1).inputValue(), String(drafts[i]),'same fixture same applied revision should not lose preview edit per poll');
    await knob(4).focus();
    await page.keyboard.press('ArrowRight');
    await check(async()=> (await num(4).inputValue())===String(drafts[3]+1),'keyboard preview did not commit');

    const presentManual=await num(4).inputValue();
    await pr.locator('[data-preview-mode="auto"]').click();
    assert.ok(await num(4).isDisabled(),'demo input is unexpectedly editable');
    const demoBefore=await pr.locator('input[type="number"]').evaluateAll(inputs=>inputs.map(e=>Number(e.value)));
    await check(async()=>JSON.stringify(await pr.locator('input[type="number"]').evaluateAll(inputs=>inputs.map(e=>Number(e.value))))!==JSON.stringify(demoBefore),'demo did not animate');
    await pr.locator('[data-preview-mode="manual"]').click();
    assert.ok(await isNum(4),'manual preview did not restore editable');
    assert.equal(await num(4).inputValue(), presentManual,'demo polluted manual local values');
    assert.deepEqual(calls,[],'editing preview or demo posted a command');
    assert.equal(await page.evaluate(()=>JSON.stringify([Object.entries(localStorage),Object.entries(sessionStorage)])),storedBefore,'preview drafts persisted');
    assert.equal(await page.evaluate(()=>window.__dmxQAStorage.length),storesBefore,'a preview edit wrote browser storage');
    const apply=page.locator('.show-toolbar button').first();
    assert.ok(await apply.isDisabled(),'preview leaked into Apply draft');
    await choose(1);
    await present(16);
    await check(async()=>await panel.locator('input[type="number"]:enabled').count()===18,'stopped BEKBOES did not expose exactly 18 preview channels');
    await previewClean(16,output[15]);
    await change(16,75);
    await choose(0);
    await present(1);
    await previewClean(4,0);
    await change(4,72);
    epoch='test_epoch_b'; output[0]=124;
    await previewClean(1,124);
    await previewClean(4,0);
    await change(4,73);
    // Fake a lost connection, then recover to the identical applied patch.
    connected=false;
    await pr.waitFor({state:'detached',timeout:4500});
    connected=true;
    await previewClean(4,0);
    await change(4,74);
    await page.locator('.rail__btn').nth(1).click();
    await panel.waitFor({state:'detached',timeout:4000});
    await railManual.click();
    await present(1);
    await previewClean(4,0);
    await change(4,75);
    // An uncommitted keyboard gesture and a committed preview value co-exist
    // during a fake external Start. Neither reaches the live form nor the wire.
    await knob(4).focus();
    await page.keyboard.down('ArrowRight');
    running=true;
    await pr.waitFor({state:'detached',timeout:4500});
    await check(async()=>await row(4).count()===1 && !(await isNum(4)),'external Start did not remove protected preview input');
    await page.keyboard.up('ArrowRight');
    await checkLiveSafety([4,13,14,15]);
    assert.deepEqual(calls,[],'external Start created a write');
    running=false;
    await previewClean(4,0);
    await change(4,76);
    // User presses Start; mock accepts only an empty command envelope.
    doStart=true;
    await page.locator('.show-toolbar__play').click();
    await check(()=>calls.some(c=>c.action==='start'),'explicit Start missing');
    await checkLiveSafety([4,13,14,15]);
    assert.deepEqual(calls,[{action:'start'}]);
    doStop=true;
    await page.locator('.show-toolbar__blackout').click();
    await check(()=>calls.some(c=>c.action==='stop'),'explicit Stop missing');
    await previewClean(4,0);
    await change(4,77);
    await page.reload();
    await railManual.click();
    await present(1);
    await previewClean(4,0);
    assert.equal(calls.length,2);
    console.log('Preview: 15/15 Spider + 18/18 BEK editable on a stopped mock; 0 writes or storage changes from edits, 6 isolation transitions, protected live rows absent; Start/Blackout payloads exact.');
    await checkLiveSafety([]);
    running=true;
    await check(async()=>!(await isNum(4)) && await captureOp().count()===1 && await captureOp().isEnabled(),'ordinary live manual is not ready');
    liveIntent=true;
    await captureOp().click();
    await check(async()=>await panel.locator('[data-owner="manual-self"]').count()===1,'owned Spider lease not acknowledged');
    await check(async()=>await isNum(1)&&await isNum(2),'ordinary Spider motor sliders not available');
    await change(1,147);
    await check(async()=>await out(1).innerText()==='147','Spider axis did not show fake actual');
    assert.equal(output[1],138,'Spider second axis changed together with first');
    await checkLiveSafety([4,13,14,15]);
    await releaseOp().click();
    await choose(1);
    await present(16);
    await captureOp().click();
    await check(async()=>await isNum(16)&&await isNum(17),'ordinary BEK head motor sliders not available');
    await change(17,152);
    await check(async()=>await out(17).innerText()==='152','BEK second axis did not show fake actual');
    await checkLiveSafety([18,19,20,21,23,28,29,30,31,32,33]);
    assert.equal(output[15],116,'other head axis changed');
    assert.equal(output[0],147,'changing a different fixture changed Spider');
    const redSource = page.locator('[data-testid="manual-source-24"]');
    await redSource.waitFor();
    await redSource.click();
    await page.locator('[role="option"]').filter({hasText:/^Низкие$/}).click();
    await check(()=>scopedSourceWrites.length===1,'no scoped source request from production UI');
    await check(async()=>await row(24).locator('[data-audio-source="bass"]').count()===1,'did not wait for matching device status');
    assert.deepEqual(Object.keys(scopedSourceWrites[0]).sort(),['action','before','field','fixture','leaseToken','patchRevision','source'].sort());
    assert.equal(scopedSourceWrites[0].field,'red');
    assert.equal(scopedSourceWrites[0].fixture.address,16);
    assert.equal(scopedSourceWrites[0].source,'bass');
    assert.equal(scopedSourceWrites[0].before,'manual');
    assert.equal(await page.locator('[data-testid="manual-source-30"],[data-testid="manual-source-16"]').count(),0);
    assert.equal(calls.filter(x=>x.action==='configure').length,0);
    const updates=calls.filter(x=>x.op==='update'&&Object.keys(x.values||{}).length);
    assert.deepEqual(updates.map(x=>({address:x.fixture.address,values:x.values,from:x.deviceTarget?.from})),[
      {address:1,values:{pan:147},from:124},{address:16,values:{tilt:152},from:137}
    ]);
    await releaseOp().click();
    await check(async()=>!(await isNum(17)),'released BEK can still write');
    autoAdvertised=true;
    const at=calls.length;
    const headAuto = panel.locator('[data-op="head-auto"]');
    await check(async()=>await headAuto.count()===1 && await headAuto.isEnabled(),'explicit main axes button unavailable for verified parked head');
    assert.ok(await releaseOp().isDisabled(),'the normal Auto control is still capable of arming a parked fixture');
    assert.equal(calls.length,at,'offering the eligible main axes action made a request');
    await headAuto.click();
    await check(()=>calls.length>at,'separate main axes action did not produce a mock request');
    assert.ok(autoSelected.has(16),'main axes control did not select the verified mock head');
    assert.equal(calls[at].op,'auto');
    assert.ok(!calls[at].values && !calls[at].config && !calls[at].deviceTarget,'explicit Auto routed preview/temporary values');
    assert.deepEqual(unexpected,[]); assert.deepEqual(errors,[]);
    console.log('Live mock: ordinary Manual owns verified 001/002 and 016/017 independently; exact scoped API commands and returned bytes; optical, reset, macro, and unknown modes not writable. Scoped Red→Bass confirmed without Configure.');
  } finally {
    if (ctx) await ctx.close();
    await browser.close();
  }
};
test().catch(e=>{console.error(e.stack);process.exitCode=1;});
