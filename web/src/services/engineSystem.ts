import type { SystemStatus } from './types'

export interface EngineSystemStatus {
  battery: number | null
  charging: boolean | null
  cpu: number | null
  ram: number | null
}
const missing: EngineSystemStatus = { battery:null, charging:null, cpu:null, ram:null }
const maxAgeMs = 6000
const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)
function percent(value: unknown) {
  return finite(value) && value >= 0 && value <= 100 ? Math.round(value) : null
}

// Derive RAM usage from the same kernel total/available values as Overview,
// not from a guessed percentage. Expired and invalid counters stay unknown.
export function engineSystem(s: SystemStatus | null | undefined, connected:boolean, elapsedMs:number): EngineSystemStatus {
  if (!s?.available || !connected || !finite(elapsedMs) || elapsedMs < 0 || !finite(s.ageMs) ||
      s.ageMs < 0 || s.ageMs + elapsedMs > maxAgeMs) return missing
  const total = s.memoryTotalBytes, available = s.memoryAvailableBytes
  const ram = finite(total) && total > 0 && finite(available) && available >= 0 && available <= total
    ? Math.round((total - available) / total * 100) : null
  return { battery: percent(s.batteryPercent), charging: typeof s.batteryCharging === 'boolean' ? s.batteryCharging : null,
    cpu: percent(s.cpuPercent), ram }
}

export function batteryIcon(s: EngineSystemStatus): string {
  if (s.charging === true) return 'battery-charging'
  if (s.battery === null || s.battery < 25) return 'battery'
  return s.battery < 75 ? 'battery-half' : 'battery-full'
}
export function statusPercent(value: number | null): string {
  return value === null ? '—' : value + '%'
}
