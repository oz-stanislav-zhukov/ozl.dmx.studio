import { fixturePlace, newId, type Bind, type BindItem, type BindStep } from '../../services/binds/model'
import type { ManualBankView } from '../fixtures/manualStrips'

export type FrameReader = (bank: ManualBankView) => number[]
export const stepKinds = ['mode', 'look', 'channel', 'fader', 'preset', 'wait', 'play'] as const
export const stepIcons: Record<BindStep['kind'], string> = {
  mode: 'lamp', look: 'stars', channel: 'toggles', fader: 'sliders2-vertical', preset: 'bookmark', wait: 'hourglass-split', play: 'play',
}
// Channels that have something to switch: a sound source or the show's motion.
export const switchable = (bank: ManualBankView) =>
  bank.strips.filter(s => s.field || bank.state?.channelsAuto?.includes(s.channel))

export function freshStep(kind: BindStep['kind'], banks: ManualBankView[], binds: readonly Bind[], own: string,
  read: FrameReader, like?: string): BindItem | null {
  const id = newId()
  if (kind === 'wait') return { id, kind, ms: 500 }
  if (kind === 'play') {
    const other = binds.find(b => b.id !== own)
    return other ? { id, kind, bind: other.id, part: 'on', together: false } : null
  }
  const fit = kind === 'look' ? banks.filter(b => b.state?.looks?.length) : banks
  const bank = fit.find(b => fixturePlace(b.fixture) === like) ?? fit[0]
  if (!bank) return null
  const fixture = fixturePlace(bank.fixture)
  if (kind === 'mode') return { id, kind, fixture, value: 'auto' }
  if (kind === 'look') return { id, kind, fixture, look: bank.state?.looks?.[0] ?? '' }
  if (kind === 'preset') return { id, kind, fixture, values: read(bank), ms: 0, together: false }
  if (kind === 'fader') return { id, kind, fixture, channel: 1, from: null, to: 255, ms: 1000, velocity: false, together: false }
  const strip = switchable(bank)[0]
  return strip ? { id, kind, fixture, channel: strip.channel, value: 'manual' } : null
}

const codes: Record<string, string> = {
  Space: '␣', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Backquote: '`', Minus: '-', Equal: '=',
  BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", Backslash: '\\', Comma: ',', Period: '.', Slash: '/',
}
export const codeName = (code: string) => codes[code] ?? code.replace(/^(Key|Digit)/, '').replace(/^Numpad/, 'Num ')
