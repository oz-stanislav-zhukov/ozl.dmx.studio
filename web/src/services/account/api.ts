import { computed, ref } from 'vue'
import type { ShowConfig } from '../types'
import type { ConnectionConfig } from '../connection'
import type { Activity, PlayPage } from './activity'

export interface AccountProfile { login: string; nick: string; name: string; avatar: string; created: number; open?: boolean; record?: boolean }
export interface Version { id: string; created: number; device: string; size: number }
export interface Device { id: string; name: string; created: number; seen: number; current: boolean }
export interface AccountState {
  signedIn: boolean; available?: boolean; login?: string; profile?: AccountProfile
  devices?: Device[]; snapshots?: Version[]; base?: string; undo?: number | null; sshLocked?: boolean; offline?: string
  accounts?: KnownAccount[]
  share?: boolean
  stageLight?: boolean
  stageSound?: boolean
}
export interface KnownAccount { login: string; nick: string; avatar: string; record: boolean; active: boolean; player: boolean; light: boolean }
export type Local = Record<string, string>
export interface Mine { local: Local; show: ShowConfig | null }
export interface Loaded {
  local: Local; show: ShowConfig | null; connection: Partial<ConnectionConfig>
  keys: { ssh?: string; admin?: string; publisher?: string }
}
interface Calls {
  state: [object, AccountState]
  register: [{ login: string; password: string; invite: string }, { recovery: string }]
  login: [{ login: string; password: string }, object]
  recover: [{ login: string; recovery: string; password: string }, object]
  password: [{ old: string; password: string }, object]
  profile: [Partial<Pick<AccountProfile, 'nick' | 'name' | 'avatar' | 'open' | 'record'>>, { profile: AccountProfile }]
  activity: [object, Activity]
  plays: [{ before: string }, PlayPage]
  dropDevice: [{ id: string }, object]
  logout: [object, object]
  switch: [{ login: string }, object]
  player: [{ login: string }, { accounts: KnownAccount[] }]
  light: [{ login: string }, { accounts: KnownAccount[] }]
  share: [{ on: boolean }, { share: boolean }]
  stageLight: [{ on: boolean }, { stageLight: boolean }]
  stageSound: [{ on: boolean }, { stageSound: boolean }]
  stageSoundSend: [{ codec: 'opus' | 'pcm'; rate: number; channels: 2; packets: ([number, string] | [number, string, number])[]; sent?: number }, { off: boolean; listening?: number }]
  upload: [Mine & { force?: boolean }, { conflict?: Version; snapshots?: Version[] }]
  download: [Mine & { id: string }, Loaded]
  undo: [Mine, Loaded]
  unlockSsh: [{ passphrase: string }, object]
}
type Reply<T> = ({ ok: true } & T) | { ok: false; code: string }
interface Bridge { call(op: string, data: object): Promise<Reply<object>> }

// Only the desktop app has it: the browser page has nowhere safe for keys.
const bridge = (window as Window & { ozlStudioAccount?: Bridge }).ozlStudioAccount
export const hasAccounts = !!bridge

export class AccountError extends Error {
  code: string
  constructor(code: string) { super(code); this.code = code }
}
export async function accountCall<K extends keyof Calls>(op: K, data: Calls[K][0]): Promise<Calls[K][1]> {
  if (!bridge) throw new AccountError('unavailable')
  let reply: Reply<object>
  // Reactive proxies cannot cross into the main process.
  try { reply = await bridge.call(op, JSON.parse(JSON.stringify(data))) } catch { throw new AccountError('failed') }
  if (!reply.ok) throw new AccountError(reply.code)
  return reply as unknown as Calls[K][1]
}

export const account = ref<AccountState>()
// Shown once. Kept here so closing the settings does not lose it.
export const recoveryCode = ref('')
// The sign-in form is open next to an account that stays signed in.
export const addingAccount = ref(false)
export const accountLabel = computed(() => account.value?.profile?.nick || account.value?.login || '')
let asked = 0
export async function refreshAccount() {
  if (!bridge) return
  const mine = ++asked
  const next = await accountCall('state', {}).catch(() => account.value ?? { signedIn: false, available: true })
  if (mine === asked) account.value = next // an older answer must not bring back the previous account
}
