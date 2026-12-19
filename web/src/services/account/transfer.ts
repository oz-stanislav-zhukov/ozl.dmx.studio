import type { ShowConfig } from '../types'
import { getConnection, reconnectConnection, saveConnection } from '../connection'
import type { Loaded, Local } from './api'

const arrived = 'ozldmx.arrived'
const fine = ['none', 'same', 'saved', 'locked', 'signed-in', 'restart-required']
export interface Arrived { show: ShowConfig | null; locked: boolean; failed: boolean; link: boolean }

export function localSettings(): Local {
  const out: Local = {}
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)
    if (key?.startsWith('ozldmx.')) out[key] = localStorage.getItem(key) ?? ''
  }
  return out
}

// Puts a loaded version in place and restarts the page on it. The show waits
// for the controller and lands in the draft: it never reaches the lights alone.
export async function settle(loaded: Loaded) {
  let link = true, changed = loaded.keys.ssh === 'saved'
  try {
    const { config } = await getConnection(), next = { ...config, ...loaded.connection }
    if (JSON.stringify(next) !== JSON.stringify(config)) { await saveConnection(next); changed = true }
  } catch { link = false }
  const note: Arrived = { show: loaded.show, link, locked: loaded.keys.ssh === 'locked',
    failed: Object.values(loaded.keys).some(value => !fine.includes(value ?? 'none')) }
  sessionStorage.setItem(arrived, JSON.stringify(note))
  for (const key of Object.keys(localSettings())) if (!(key in loaded.local)) localStorage.removeItem(key)
  for (const [key, value] of Object.entries(loaded.local)) localStorage.setItem(key, value)
  // Reloads by itself once connected; a running output refuses and stays as is.
  if (changed && !note.locked) await reconnectConnection().catch(() => {})
  window.location.reload()
}

export function takeArrived(): Arrived | null {
  const raw = sessionStorage.getItem(arrived)
  sessionStorage.removeItem(arrived)
  try { return raw ? JSON.parse(raw) as Arrived : null } catch { return null }
}
