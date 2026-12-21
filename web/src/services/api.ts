import type {HelperStatus,Profile,BridgeInfo} from './types'
import type {FixtureManualWireCommand} from './fixtureManualWire'
import type {FixturePositionCommand} from './fixturePositionWire'

async function request<T>(path:string,data?:unknown,signal?:AbortSignal,keepalive=false):Promise<T>{
 const body=data===undefined?undefined:JSON.stringify(data)
 if(body!==undefined&&new TextEncoder().encode(body).length>65536)throw new Error('Configuration exceeds 65536 bytes')
 const timeout=AbortSignal.timeout(5000)
 const response=await fetch(path,{method:body===undefined?'GET':'POST',headers:body===undefined?undefined:{'Content-Type':'application/json'},body,cache:'no-store',credentials:'same-origin',redirect:'error',signal:signal?AbortSignal.any([timeout,signal]):timeout,keepalive})
 const text=await response.text();let value:unknown
 try{value=JSON.parse(text)}catch{throw new Error('HTTP '+response.status+': '+(text||'Invalid JSON response'))}
 if(!response.ok){const error=value as {error?:string;message?:string};throw new Error('HTTP '+response.status+': '+(error?.error||error?.message||text))}
 if(!value||typeof value!=='object')throw new Error('Invalid helper response')
 return value as T
}
export async function getStatus(signal?:AbortSignal){const s=await request<HelperStatus>('/api/status',undefined,signal);if(!s.config||typeof s.running!=='boolean')throw new Error('Incomplete helper status');return s}
export function action(data:Record<string,unknown>,keepalive=false){return request<HelperStatus>('/api/action',data,undefined,keepalive)}
export function fixtureManualAction(data:FixtureManualWireCommand,signal?:AbortSignal){return request<unknown>('/api/action',data,signal)}
export function fixtureSourceAction(data:import('./scopedManualSource').SourceRequest,signal:AbortSignal){
 return request<unknown>('/api/action',data,signal)
}
export function fixturePositionAction(data:FixturePositionCommand){return request<unknown>('/api/action',data)}
export function deckControlAction(data:Record<string,unknown>){return request<unknown>('/api/action',data)}
export function liveSoundAction(after:number,signal?:AbortSignal){return request<{rate:number;from:number;next:number;data:string}>('/api/action',{action:'live-sound',after},signal)}
export function getCatalog(){return request<Profile[]>('/api/profiles')}
export function getBridgeInfo(){return request<BridgeInfo>('/api/info')}
