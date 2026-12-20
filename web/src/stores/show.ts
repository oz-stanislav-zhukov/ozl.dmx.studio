import {ref,computed} from 'vue'
import {defineStore} from 'pinia'
import type {ShowConfig,HelperStatus,Profile,BridgeInfo,AudioStatus} from '../services/types'
import * as api from '../services/api'
import {defaultConfig} from '../services/defaults'
import {plain,profileDefinition,validateConfig,validatePatch,widths,buildConfig,importedShow} from '../services/configuration'
import {ClockCursor} from '../services/clock'
import {FlashLease} from '../services/flash'
import {StatusStream} from '../services/statusStream'
import {fixtureLayoutConfigure} from '../services/fixtureLayoutMerge'
import {appliedStudioAuto,studioAutoPartialConfigure} from '../services/studioAuto'
import {draftManualAudioSource,editManualAudioBinding,manualAudioConfigure,type ManualAudioField,type ManualAudioFixture,type ManualSourceChoice} from '../services/manualChannelAudio'

export const useShowStore=defineStore('show',()=>{
 const status=ref<HelperStatus|null>(null),draft=ref<ShowConfig>(defaultConfig()),baseline=ref<ShowConfig>(defaultConfig())
 const catalog=ref<Profile[]>([]),bridgeInfo=ref<BridgeInfo|null>(null)
 const loading=ref(true),linkAlive=ref(false),rtt=ref(0),lastReceived=ref(0),now=ref(performance.now())
 const pollIntervalMs=ref(200)
 try{const saved=Number(localStorage.getItem('ozldmx.pollMs'));if([100,200,500,1000].includes(saved))pollIntervalMs.value=saved}catch{/* Session defaults if storage is unavailable. */}
 // 'push': the console sends by itself; 'poll': Studio asks every interval.
 const statusMode=ref<'push'|'poll'>('push'),pushing=ref(false)
 try{if(localStorage.getItem('ozldmx.statusMode')==='poll')statusMode.value='poll'}catch{/* Default. */}
 const rawConnectionError=ref(''),actionError=ref(''),actionMessage=ref(''),pending=ref(0)
 const statusElapsedMs=computed(()=>Math.max(0,now.value-lastReceived.value))
 const connected=computed(()=>linkAlive.value&&now.value-lastReceived.value<=1500)
 const connectionError=computed(()=>rawConnectionError.value||(linkAlive.value&&!connected.value?'Status is stale; waiting for the controller':''))
 const busy=computed(()=>pending.value>0)
 const dirty=computed(()=>JSON.stringify(draft.value)!==JSON.stringify(baseline.value))
 const fixtureCount=computed(()=>status.value?.config.patch?.length??0)
 const cursor=new ClockCursor(),clockView=ref(cursor.view(now.value))
 const profiles=computed(()=>{const map=widths(status.value,draft.value);for(const p of catalog.value)if(!map.has(p.name))map.set(p.name,p.channels.length);return [...map].map(([name,width])=>({name,width})).sort((a,b)=>a.name.localeCompare(b.name))})
 const audioView=computed<AudioStatus|null>(()=>{
  const audio=status.value?.audio;if(!audio)return null
  if(!connected.value||audio.available&&(audio.ageMs<0||audio.ageMs+now.value-lastReceived.value>1500))return{...audio,available:false,state:'stale',level:0,bass:0,mid:0,high:0,hit:0,dbFS:-120}
  return audio
 })
 const message=(error:unknown)=>error instanceof Error?error.message:String(error)
 const flash=new FlashLease(()=>connected.value&&!busy.value&&!!status.value?.running&&!!status.value?.config.smokeArmed,error=>{actionError.value=message(error)})
 let inFlight=false,queued=false,epoch=0,disposed=true,mutationChain:Promise<unknown>=Promise.resolve()
 let poll:ReturnType<typeof setInterval>|undefined,timer:ReturnType<typeof setInterval>|undefined,controller:AbortController|undefined
 function setPollInterval(ms:number){
  if(![100,200,500,1000].includes(ms))throw new Error('Unsupported polling interval')
  pollIntervalMs.value=ms;try{localStorage.setItem('ozldmx.pollMs',String(ms))}catch{/* Session setting. */}
  clearInterval(poll);if(!disposed)poll=setInterval(()=>{pushing.value=stream.fresh;if(!document.hidden&&!pushing.value)void refresh()},ms)
 }

 // A pushed reading taken before an action must not undo its answer on screen.
 let settledAt=0
 function nextEpoch(){++epoch;settledAt=performance.now()+Math.max(250,rtt.value)}
 const stream=new StatusStream(s=>{
  const received=performance.now()
  if(disposed||pending.value||received<settledAt)return
  accept(s,received-Math.max(0,Number(s.streamRttMs)||0));loading.value=false
 })
 function followStream(){stream.set(!disposed&&!document.hidden&&statusMode.value==='push')}
 function setStatusMode(mode:'push'|'poll'){
  statusMode.value=mode;try{localStorage.setItem('ozldmx.statusMode',mode)}catch{/* Session setting. */}
  followStream()
 }

 function replaceDraft(config:ShowConfig){const normalized={...defaultConfig(),...plain(config)};baseline.value=plain(normalized);draft.value=plain(normalized)}
 function accept(s:HelperStatus,started:number){
  const refreshInfo=!linkAlive.value||status.value===null
  const received=performance.now();rtt.value=received-started;lastReceived.value=received;now.value=received;linkAlive.value=true;rawConnectionError.value=''
  const initial=!status.value,canReplace=!dirty.value
  if(initial&&dirty.value){const changes=Object.fromEntries(Object.entries(draft.value).filter(([key,value])=>JSON.stringify(value)!==JSON.stringify(baseline.value[key])));const normalized={...defaultConfig(),...plain(s.config)};baseline.value=plain(normalized);draft.value={...normalized,...changes} as ShowConfig}
  // Rebase the independently applied mode if it was not edited locally (or
  // already committed elsewhere). Leaving other draft values intact matters.
  const lightOwner=appliedStudioAuto(s)
  if(!initial&&!canReplace&&lightOwner!==null){
   const requested=draft.value.studioAuto
   if(requested===undefined||requested===baseline.value.studioAuto||requested===lightOwner){
    baseline.value.studioAuto=lightOwner
    draft.value.studioAuto=lightOwner
   }
  }
  status.value=s;if(canReplace)replaceDraft(s.config)
  if(refreshInfo)void api.getBridgeInfo().then(info=>{if(!disposed)bridgeInfo.value=info}).catch(()=>{})
  cursor.update(s.clock,received,rtt.value);clockView.value=cursor.view(received)
  if(!s.running||!s.config.smokeArmed)flash.end()
 }
 async function refresh():Promise<void>{
  if(disposed)return
  if(inFlight||pending.value){queued=true;return}
  inFlight=true;queued=false;const revision=epoch,started=performance.now();controller=new AbortController()
  try{const s=await api.getStatus(controller.signal);if(!disposed&&revision===epoch)accept(s,started)}
  catch(error){if(!disposed&&revision===epoch){linkAlive.value=false;rawConnectionError.value=message(error);cursor.clear();clockView.value=cursor.view(performance.now());flash.end()}}
  finally{inFlight=false;loading.value=false;if(queued&&!pending.value&&!disposed)queueMicrotask(()=>void refresh())}
 }
 // A manual fixture ACK is not a full status. Discard an older in-flight
 // GET and let the existing poller confirm it without stalling Blackout.
 function refreshAfterFixtureAction(){nextEpoch();void refresh()}
 function mutate(data:Record<string,unknown>,sentDraft?:ShowConfig):Promise<void>{
  nextEpoch();pending.value++;flash.end();actionError.value='';actionMessage.value=''
  const run=async()=>{
   const started=performance.now()
   try{const response=await api.action(data);if(disposed)return
    // Serialize mutations, and invalidate any GET started before this mutation.
    nextEpoch()
    const unchanged=sentDraft&&JSON.stringify(draft.value)===JSON.stringify(sentDraft)
    const edited=dirty.value
    if(response.config){accept(response,started);if(data.action==='configure'){
     const normalized={...defaultConfig(),...plain(response.config)}
     if(unchanged)replaceDraft(normalized);else if(edited)baseline.value=normalized
    }}
    actionMessage.value=String(data.action)
   }catch(error){actionError.value=message(error);throw error}
   finally{pending.value--;if(!disposed)void refresh()}
  }
  const result=mutationChain.catch(()=>{}).then(run);mutationChain=result;return result
 }
 async function apply(){
  if(!connected.value||!status.value){actionError.value='Connect to the controller before applying configuration';throw new Error(actionError.value)}
  let command:Record<string,unknown>
  try{const localDraft=plain(draft.value),config=buildConfig(status.value,localDraft,baseline.value)
   if(status.value.running&&['outputs','patch','customProfiles'].some(key=>JSON.stringify(config[key])!==JSON.stringify(status.value!.config[key])))throw new Error('Stop output before changing patch, routes or channel maps')
   const withLayout=fixtureLayoutConfigure(status.value,config,localDraft,baseline.value)
   const withOwnership=studioAutoPartialConfigure(status.value,withLayout,localDraft,baseline.value)
   command=manualAudioConfigure(status.value,withOwnership,localDraft,baseline.value)
  }catch(error){actionError.value=message(error);throw error}
  await mutate(command,plain(draft.value))
 }
 // Rebase only the field confirmed by the controller. Never send, revert or
 // mark other draft edits as applied, including local edits made in flight.
 function settleManualSource(fixture:ManualAudioFixture,field:ManualAudioField,source:ManualSourceChoice,draftAtClick:ManualSourceChoice){
  const draftNow=draftManualAudioSource(draft.value,fixture,field)
  editManualAudioBinding(baseline.value,fixture,field,source)
  if(draftNow===draftAtClick||draftNow===source)editManualAudioBinding(draft.value,fixture,field,source)
 }
 async function startOutput(){
  if(!connected.value){actionError.value='Controller is offline';throw new Error(actionError.value)}
  if(dirty.value){actionError.value='Apply configuration before starting output';throw new Error(actionError.value)}
  await mutate({action:'start'})
 }
 function blackout(){return mutate({action:'stop'})}
 function revert(){if(status.value)replaceDraft(status.value.config);actionError.value='';actionMessage.value=''}
 function importProfile(raw:unknown){
  if(status.value?.capabilities?.customProfiles!==1)throw new Error('Controller does not support custom profiles')
  const single=raw&&typeof raw==='object'&&!Array.isArray(raw)&&'version' in raw
  if(!raw||typeof raw!=='object'||Array.isArray(raw))throw new Error('Expected a profile or profile collection')
  const items=single?[raw]:Object.values(raw)
  if(items.length>128)throw new Error('Too many profiles')
  const profiles=items.map(profileDefinition),next={...draft.value.customProfiles}
  for(const profile of profiles){
   if(Object.hasOwn(status.value.profiles,profile.name)&&!Object.hasOwn(status.value.config.customProfiles??{},profile.name))throw new Error('Cannot replace a built-in profile')
   next[profile.name]=profile
  }
  draft.value.customProfiles=next
 }
 function addFixture(profileName:string,universe:number,address:number){
  const config=plain(draft.value)
  if(!widths(status.value,config).has(profileName)){const profile=catalog.value.find(p=>p.name===profileName);if(!profile)throw new Error('Unknown fixture profile');if(status.value?.capabilities?.customProfiles!==1)throw new Error('Update controller for custom profiles');config.customProfiles={...config.customProfiles,[profileName]:profileDefinition(profile)}}
  config.patch.push({profile:profileName,universe,address,x:.5,y:.5});validatePatch(config.patch,widths(status.value,config));draft.value=config
 }
 function removeFixture(index:number){if(index<0||index>=draft.value.patch.length)return;draft.value.patch.splice(index,1)}
 function setJSON(kind:'outputs'|'patch',text:string){let raw:unknown;try{raw=JSON.parse(text)}catch(error){throw new Error(kind.toUpperCase()+': '+message(error))};if(!Array.isArray(raw))throw new Error(kind+' must be a JSON array');const config={...plain(draft.value),[kind]:raw};validateConfig(config,status.value);draft.value=config}
 function importShow(raw:unknown){const config=importedShow(raw);validateConfig(config,status.value);draft.value=config}
 function holdSmoke(){flash.begin()}
 function releaseSmoke(){flash.end()}
 function clearAction(){actionError.value='';actionMessage.value=''}
 function onVisibility(){if(document.hidden)flash.end();else void refresh();followStream()}
 function start(){if(!disposed)return;disposed=false;loading.value=true;void refresh()
  void api.getCatalog().then(items=>{if(!disposed)catalog.value=items.map(profileDefinition)}).catch(error=>{actionError.value=message(error)})
  void api.getBridgeInfo().then(info=>{if(!disposed)bridgeInfo.value=info}).catch(()=>{})
  setPollInterval(pollIntervalMs.value);followStream()
  timer=setInterval(()=>{now.value=performance.now();const view=cursor.view(now.value);if(JSON.stringify(view)!==JSON.stringify(clockView.value))clockView.value=view;if(!connected.value)flash.end()},50)
  window.addEventListener('blur',releaseSmoke);window.addEventListener('pagehide',releaseSmoke);document.addEventListener('visibilitychange',onVisibility)
 }
 function dispose(){disposed=true;followStream();controller?.abort();clearInterval(poll);clearInterval(timer);flash.end();window.removeEventListener('blur',releaseSmoke);window.removeEventListener('pagehide',releaseSmoke);document.removeEventListener('visibilitychange',onVisibility)}
 return{status,draft,catalog,bridgeInfo,connected,statusElapsedMs,loading,busy,rtt,dirty,connectionError,actionError,actionMessage,clockView,audioView,profiles,fixtureCount,pollIntervalMs,setPollInterval,statusMode,setStatusMode,pushing,start,dispose,refresh,refreshAfterFixtureAction,settleManualSource,apply,startOutput,blackout,revert,addFixture,removeFixture,importProfile,importShow,setJSON,holdSmoke,releaseSmoke,clearAction}
})
