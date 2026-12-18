import type { HelperStatus, Route } from '../../services/types'

export const MAX_OUTPUTS = 8
export const outputKinds = ['ftdi', 'udmx', 'artnet', 'sacn'] as const
export type OutputKind = typeof outputKinds[number]
type RouteState = 'configured' | 'draft' | 'lastKnown' | 'unknown'

export interface OutputFields {
  protocol: OutputKind
  universe: number
  device: string
  host: string
  bus: number
  address: number
}

export function outputKind(value: unknown): OutputKind | null {
  return outputKinds.find(kind => kind === value) ?? null
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function inRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
}

function plainText(value: unknown): string {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 256) : ''
}

function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, part) => record(part)
    ? Object.fromEntries(Object.keys(part).sort().map(key => [key, part[key]])) : part)
}

export function outputSummary(draft: unknown, status: HelperStatus | null, connected: boolean, loading: boolean) {
  const local: unknown[] = Array.isArray(draft) ? draft : []
  const applied = Array.isArray(status?.config?.outputs) ? status.config.outputs : null
  const initial = loading && !status
  const isDraft = applied ? canonical(local) !== canonical(applied) : local.length > 0
  const running = connected && typeof status?.running === 'boolean' ? status.running : null
  const error = connected ? plainText(status?.error) : ''
  const rows = local.map((item, index) => {
    const route = record(item) ? item as Route : null
    const kind = outputKind(route?.protocol)
    const universe = inRange(route?.universe, 1, 32768) ? route.universe : null
    const endpoint = kind === 'ftdi' ? plainText(route?.device)
      : kind === 'artnet' || kind === 'sacn' ? plainText(route?.host) : ''
    const usb = kind === 'udmx' && inRange(route?.bus, 1, 255) && inRange(route?.address, 1, 127)
      ? { bus: route.bus, address: route.address } : null
    const editable = !!route && !!kind
    const validForDisplay = editable && universe !== null && (!!endpoint || !!usb)
    const same = applied !== null && index < applied.length && canonical(item) === canonical(applied[index])
    const state: RouteState = !validForDisplay ? 'unknown' : !same ? 'draft' : connected ? 'configured' : 'lastKnown'
    return { index, route, kind, universe, endpoint, usb, editable, state }
  })
  return { rows, isDraft, running, error, initial, appliedCount: applied?.length ?? null }
}

export function fieldsForOutput(route?: Route): OutputFields {
  return {
    protocol: outputKind(route?.protocol) ?? 'ftdi',
    universe: inRange(route?.universe, 1, 32768) ? route.universe : 1,
    device: plainText(route?.device), host: plainText(route?.host),
    bus: inRange(route?.bus, 1, 255) ? route.bus : 1,
    address: inRange(route?.address, 1, 127) ? route.address : 1,
  }
}

type FieldError = 'protocol' | 'universe' | 'device' | 'host' | 'bus' | 'address' | 'duplicate' | 'limit' | 'changed'

function validIPv4(value: string) {
  const parts = value.split('.')
  return parts.length === 4 && parts.every(part => /^(?:0|[1-9]\d{0,2})$/.test(part) && Number(part) <= 255)
}

// Produce a JSON-editor-compatible local draft. Never send a request here.
export function editOutputDraft(base: readonly Route[], index: number | null, fields: OutputFields):
  { routes: Route[]; error?: never } | { error: FieldError; routes?: never } {
  if (index === null && base.length >= MAX_OUTPUTS) return { error: 'limit' }
  if (index !== null && (!Number.isInteger(index) || index < 0 || !outputKind(base[index]?.protocol))) return { error: 'changed' }
  if (!outputKind(fields.protocol)) return { error: 'protocol' }
  if (!inRange(fields.universe, 1, 32768)) return { error: 'universe' }

  const original = index === null ? {} : base[index] ?? {}
  const next: Route = { ...original, protocol: fields.protocol, universe: fields.universe }
  if (index !== null && base[index]?.protocol !== fields.protocol) {
    delete next.device
    delete next.host
    delete next.bus
    delete next.address
  }
  if (fields.protocol === 'ftdi') {
    const device = fields.device.trim()
    if (!/^\/dev\/tty(?:USB|ACM)[^/\s]*$/.test(device) || device.length > 256) return { error: 'device' }
    if (base.some((r, i) => i !== index && r?.protocol === 'ftdi' && r.device === device)) return { error: 'duplicate' }
    next.device = device
  } else if (fields.protocol === 'udmx') {
    if (!inRange(fields.bus, 1, 255)) return { error: 'bus' }
    if (!inRange(fields.address, 1, 127)) return { error: 'address' }
    if (base.some((r, i) => i !== index && r?.protocol === 'udmx' && r.bus === fields.bus && r.address === fields.address)) {
      return { error: 'duplicate' }
    }
    next.bus = fields.bus
    next.address = fields.address
  } else {
    const host = fields.host.trim()
    if (!validIPv4(host)) return { error: 'host' }
    next.host = host
  }

  return { routes: index === null ? [...base, next] : base.map((route, i) => i === index ? next : route) }
}
