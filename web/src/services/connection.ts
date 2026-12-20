export interface ConnectionConfig {host:string;user:string;sshPort:number;localPort:number;remotePort:number;consoleEnabled:boolean;localConsolePort:number;remoteConsolePort:number;webAddress:string;connectTimeoutSec:number;keepAliveSec:number;keepAliveCount:number}
export interface ConnectionState {config:ConnectionConfig;active:ConnectionConfig|null;connected:boolean;error:string;configPath:string;restartRequired:boolean}
export interface Diagnostics {checkedAt:string;checks:Record<string,{ok:boolean;skipped?:boolean;durationMs:number;latencyMs?:number;details:string}>}
async function request<T>(path:string,data?:unknown):Promise<T>{
 const response=await fetch('/api/connection'+path,{method:data===undefined?'GET':'POST',headers:data===undefined?undefined:{'Content-Type':'application/json'},body:data===undefined?undefined:JSON.stringify(data),cache:'no-store',credentials:'same-origin',redirect:'error',signal:AbortSignal.timeout(40000)})
 const text=await response.text();let value:unknown;try{value=JSON.parse(text)}catch{throw new Error(`HTTP ${response.status}: ${text}`)}
 if(!response.ok)throw new Error((value as {error?:string}).error??`HTTP ${response.status}`)
 return value as T
}
export const getConnection=()=>request<ConnectionState>('')
export const saveConnection=(config:ConnectionConfig)=>request<ConnectionState>('',config)
export const testConnection=(config:ConnectionConfig)=>request<Diagnostics>('/test',config)
export async function reconnectConnection(reload=true){const state=await request<ConnectionState>('/reconnect',{});if(state.connected&&reload)window.location.reload();return state}
export const defaultConnection=()=>request<ConnectionConfig>('/defaults')
