import type { HelperStatus } from '../../services/types'

export const DMX_SIZE = 512

type DmxValue = number | null
export type Position = Readonly<{ x: number; y: number }>

export interface MonitorFixture {
  index: number
  name: string
  profile: string
  universe: number
  address: number
  end: number | null
  labels: string[]
  position: Position | null
}

export interface MonitorFrame {
  values: readonly DmxValue[]
  received: number
}

export interface MonitorCell {
  address: number
  value: DmxValue
  label: string
  assigned: boolean
}

export type Coverage = { state: 'unmapped' | 'none' | 'partial' | 'complete'; read: number; width: number }

export const EMPTY_FRAME: MonitorFrame = { values: Array<DmxValue>(DMX_SIZE).fill(null), received: 0 }

function integer(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
}

function position(x: unknown, y: unknown): Position | null {
  if (typeof x !== 'number' || typeof y !== 'number' || !(x >= 0 && x <= 1 && y >= 0 && y <= 1)) return null
  return { x, y }
}

// Applied patch and controller profile definitions only. Never align live values
// against the browser's draft or a profile bundled with a different controller.
export function monitorFixtures(status: HelperStatus | null): MonitorFixture[] {
  const config = status?.config
  if (!config || !Array.isArray(config.patch)) return []
  return config.patch.flatMap((fixture, index) => {
    if (!fixture || !integer(fixture.universe, 1, 32768) || !integer(fixture.address, 1, DMX_SIZE)
      || typeof fixture.profile !== 'string' || !fixture.profile.trim()) return []
    const summary = status?.profiles
    const custom = config.customProfiles
    const liveLabels = summary && Object.hasOwn(summary, fixture.profile) ? summary[fixture.profile] : undefined
    const customChannels = custom && Object.hasOwn(custom, fixture.profile) ? custom[fixture.profile]?.channels : undefined
    const labels = Array.isArray(liveLabels)
      ? liveLabels.map(label => typeof label === 'string' ? label : '')
      : (Array.isArray(customChannels) ? customChannels.map(channel => channel?.label || channel?.source || '') : [])
    const last = fixture.address + labels.length - 1
    const end = integer(last, fixture.address, DMX_SIZE) ? last : null
    const name = typeof fixture.name === 'string' ? fixture.name.trim() : ''
    return [{ index, name: name || fixture.profile, profile: fixture.profile, universe: fixture.universe,
      address: fixture.address, end, labels: end === null ? [] : labels, position: position(fixture.x, fixture.y) }]
  })
}

function frameUniverse(key: string): number | null {
  if (!/^[1-9]\d{0,4}$/.test(key)) return null
  const id = Number(key)
  return integer(id, 1, 32768) ? id : null
}

export function monitorUniverses(status: HelperStatus | null, fixtures: readonly MonitorFixture[]): number[] {
  const universes = new Set(fixtures.map(f => f.universe))
  const outputs = status?.config?.outputs
  for (const route of Array.isArray(outputs) ? outputs : []) {
    if (integer(route?.universe, 1, 32768)) universes.add(route.universe)
  }
  for (const [key, data] of Object.entries(status?.frames ?? {})) {
    const universe = frameUniverse(key)
    if (universe !== null && Array.isArray(data)) universes.add(universe)
  }
  return [...universes].sort((a, b) => a - b)
}

export function monitorFrames(status: HelperStatus | null, connected: boolean): Map<number, MonitorFrame> {
  const frames = new Map<number, MonitorFrame>()
  if (!connected) return frames
  for (const [key, data] of Object.entries(status?.frames ?? {})) {
    const universe = frameUniverse(key)
    if (universe === null || !Array.isArray(data)) continue
    let received = 0
    const values = Array.from({ length: DMX_SIZE }, (_, i) => {
      const value: unknown = data[i]
      if (!integer(value, 0, 255)) return null
      received++
      return value
    })
    frames.set(universe, { values, received })
  }
  return frames
}

export function fixtureCoverage(fixture: MonitorFixture, frame: MonitorFrame): Coverage {
  const { address, end } = fixture
  if (end === null) return { state: 'unmapped', read: 0, width: 0 }
  const width = end - address + 1
  let read = 0
  for (let slot = address; slot <= end; slot++) if (frame.values[slot - 1] != null) read++
  return { state: !read ? 'none' : read === width ? 'complete' : 'partial', read, width }
}

export function assignedCells(fixture: MonitorFixture, frame: MonitorFrame): MonitorCell[] {
  if (fixture.end === null) return []
  return fixture.labels.map((label, i) => ({
    address: fixture.address + i, value: frame.values[fixture.address + i - 1] ?? null, label, assigned: true,
  }))
}

export function universeCells(fixtures: readonly MonitorFixture[], frame: MonitorFrame): MonitorCell[] {
  const labels = new Map<number, string>()
  for (const fixture of fixtures) {
    if (fixture.end === null) continue
    for (let address = fixture.address; address <= fixture.end; address++) {
      labels.set(address, fixture.labels[address - fixture.address] ?? '')
    }
  }
  return Array.from({ length: DMX_SIZE }, (_, i) => {
    const address = i + 1
    return { address, value: frame.values[i] ?? null, label: labels.get(address) ?? '', assigned: labels.has(address) }
  })
}

export function fixturePins(fixtures: readonly MonitorFixture[]) {
  const groups = new Map<string, { key: string; x: number; y: number; fixtures: MonitorFixture[] }>()
  for (const f of fixtures) {
    if (!f.position) continue
    const { x, y } = f.position
    const key = x + ':' + y
    const at = groups.get(key)
    if (at) at.fixtures.push(f)
    else groups.set(key, { key, x, y, fixtures: [f] })
  }
  return [...groups.values()]
}

export function formatAddress(n: number) {
  return String(n).padStart(3, '0')
}

export function fixtureRange(f: MonitorFixture): string {
  return formatAddress(f.address) + (f.end !== null && f.end !== f.address ? '–' + formatAddress(f.end) : '')
}

const sent = (cells: readonly MonitorCell[], name: string) => cells.find(cell => cell.label.trim().toLowerCase() === name)?.value ?? null

// Both Spider legs carry the same colour order: LED 1-4 and LED 5-8.
const SPIDER = 'LED Mini Spider 15CH Show'
export const SPIDER_ORDER = ['red', 'green', 'blue', 'white'] as const

// How bright each Spider lens is (0..1) with its master; null without its values.
export function spiderLevels(profile: string, cells: readonly MonitorCell[]): number[] | null {
  const master = profile === SPIDER ? sent(cells, 'intensity') : null
  if (master === null) return null
  return Array.from({ length: 8 }, (_, i) => (sent(cells, 'led' + (i + 1)) ?? 0) / 255 * master / 255)
}

// Where the two Spider legs are turned: its pan and tilt channels.
export function spiderMotion(profile: string, cells: readonly MonitorCell[]): { a: number; b: number; shutter: number } | null {
  if (profile !== SPIDER) return null
  return { a: Number(sent(cells, 'pan') ?? 128), b: Number(sent(cells, 'tilt') ?? 128), shutter: cells[3]?.value ?? 0 }
}

export type StrobeValues = { master: number; red: number; green: number; blue: number; speed: number }

export function rgbStrobeLevels(profile: string, cells: readonly MonitorCell[]): StrobeValues | null {
  if (profile !== 'RGB Strobe 7CH') return null
  // Keep the housing visible even before the first complete frame.
  const channel = (i: number) => cells[i]?.value ?? 0
  return { master: channel(0), red: channel(1), green: channel(2), blue: channel(3), speed: channel(4) }
}

// BEKBOES DW-8BLL 18CH by its local channels, for the 3D picture on the plan.
const BEK = 'BEKBOES DW-8BLL 18CH'
const BEK_LOCAL = { pan: 1, tilt: 2, spin: 3, panel1: 5, panel2: 6, dim: 7, shutter: 8, r: 9, g: 10, b: 11, w: 12, red1: 13, red2: 14, green1: 15, green2: 16, strobe: 17 } as const
export type BekValues = Record<keyof typeof BEK_LOCAL, number>
export function bekLevels(profile: string, cells: readonly MonitorCell[]): BekValues | null {
  if (profile !== BEK || cells.length < 17 || cells.every(cell => cell.value === null)) return null
  return Object.fromEntries(Object.entries(BEK_LOCAL).map(([name, local]) => [name, Number(cells[local - 1]?.value ?? 0)])) as BekValues
}

// The colour a fixture is sent: red, green, blue and white together.
export function sentColour(cells: readonly MonitorCell[], profile = ''): string | undefined {
  const of = (name: string) => {
    const n = SPIDER_ORDER.findIndex(ink => ink === name) + 1
    const pair = profile === SPIDER ? [sent(cells, 'led' + n), sent(cells, 'led' + (n + 4))] : [sent(cells, name)]
    return pair.some(value => value === null) ? null : Math.max(...pair.map(Number))
  }
  const rgb = [of('red'), of('green'), of('blue')]
  if (rgb.some(value => value === null)) return undefined
  const white = of('white') ?? 0
  return rgb.some(Boolean) || white ? `rgb(${rgb.map(value => Math.min(255, value! + white)).join(' ')})` : undefined
}
