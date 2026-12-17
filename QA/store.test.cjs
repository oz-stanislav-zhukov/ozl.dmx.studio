const assert=require('node:assert/strict');
const {createPinia,setActivePinia}=require('pinia');
let now=100,ids=0;const intervals=new Map(),timeouts=new Map(),events={},requests=[];
Object.defineProperty(globalThis,'performance',{value:{now:()=>now},configurable:true});
globalThis.setInterval=(fn)=>{intervals.set(++ids,fn);return ids};globalThis.clearInterval=id=>intervals.delete(id);
globalThis.setTimeout=fn=>{timeouts.set(++ids,fn);return ids};globalThis.clearTimeout=id=>timeouts.delete(id);
globalThis.document={hidden:false,addEventListener:(type,fn)=>{events[type]=fn},removeEventListener:(type)=>{delete events[type]}};
globalThis.window={addEventListener:(type,fn)=>{events[type]=fn},removeEventListener:(type)=>{delete events[type]}};
globalThis.fetch=(path,options)=>new Promise((resolve,reject)=>{const req={path,options,resolve,reject};if(path==='/api/profiles')resolve(response([]));else if(path==='/api/info')resolve(response({version:'test'}));else requests.push(req)});
const response=(value,code=200)=>({ok:code<400,status:code,text:async()=>JSON.stringify(value)});
const flush=async()=>{for(let i=0;i<5;i++)await new Promise(setImmediate)};
const {useShowStore}=require('./store-js/stores/show.js');const {defaultConfig}=require('./store-js/services/defaults.js');
const status=(extra={})=>({running:false,config:defaultConfig(),profiles:{'LED Par':['dimmer','red','green','blue']},clock:{source:'deck',deck:1,playing:true,bpm:128,beat:0},capabilities:{customProfiles:1,audioReactive:1},...extra});
(async()=>{
 setActivePinia(createPinia());const s=useShowStore();s.setPollInterval(100);assert.equal(s.pollIntervalMs,100);assert.throws(()=>s.setPollInterval(50),/Unsupported/);s.setPollInterval(200);
 try{
 s.start();s.draft.intensity=55;const initial=status();initial.config.patch=[{profile:'LED Par',universe:1,address:1}];requests.shift().resolve(response(initial));await flush();assert.equal(s.draft.intensity,55);assert.equal(s.draft.patch.length,1);assert.equal(s.dirty,true);
 const pending=s.apply();await flush();const configure=requests.shift();assert.equal(JSON.parse(configure.options.body).config.intensity,55);s.draft.intensity=77;const configured=status();configured.config={...initial.config,intensity:55};configure.resolve(response(configured));await pending;await flush();assert.equal(s.draft.intensity,77);assert.equal(s.dirty,true);
 let poll=requests.shift();poll.resolve(response(configured));await flush();assert.equal(s.draft.intensity,77);
 s.revert();assert.equal(s.draft.intensity,55);assert.equal(s.dirty,false);
 // Old status is discarded, mutations serialize, and action errors persist.
 void s.refresh();poll=requests.shift();const failed=s.startOutput().catch(()=>{});await flush();const start=requests.shift();start.resolve(response({error:'bad route'},422));await failed;poll.resolve(response(status({running:true})));await flush();assert.match(s.actionError,/422/);assert.equal(s.status.running,false);
 requests.shift().resolve(response(configured));await flush();assert.match(s.actionError,/422/);
 // Held flash release queues after in-flight true, including blur.
 const ready=status({running:true});ready.config={...configured.config,smokeArmed:true};void s.refresh();requests.shift().resolve(response(ready));await flush();s.holdSmoke();await flush();const held=requests.shift();assert.equal(JSON.parse(held.options.body).held,true);events.blur();await flush();assert.equal(requests.length,0);held.resolve(response(ready));await flush();const released=requests.shift();assert.equal(JSON.parse(released.options.body).held,false);released.resolve(response(ready));await flush();assert.equal(timeouts.size,0);
 // A stale link clears clock/availability without reporting physical STOP.
 now+=1600;for(const fn of intervals.values())fn();await flush();assert.equal(s.connected,false);assert.equal(s.clockView.stale,true);assert.equal(s.status.running,true);
 console.log('Store checks passed: edits before initial load/during Apply, stale GET rejection, persistent HTTP error, Flash ordering/blur, stale link.');
 }finally{s.dispose()}
})().catch(error=>{console.error(error);process.exitCode=1});
