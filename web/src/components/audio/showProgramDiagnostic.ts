import type { AudioStatus, HelperStatus, ShowConfig } from '../../services/types'
import { autoStyle } from './audioFlow.ts'

const effectKeys = [
  ['lasers', 'showLasers'],
  ['led', 'showLEDStrobe'],
  ['yellow', 'showYellowStrobe'],
  ['strobe', 'showStrobe'],
] as const

type EffectID = typeof effectKeys[number][0]
type Rule = 'offline' | 'unsupported' | 'protected' | 'manual' | 'phrases' | 'tempo' | 'stopped' |
  'routeError' | 'disabled' | 'zeroSpeed' | 'noMapping' | 'noRoute' | 'paused' | 'noAudio' |
  'silent' | 'readyLED' | 'noFrame' | 'frameZero' | 'frameNonzero'

type Slot = { universe: number; address: number }
type Effect = { id: EffectID; applied: boolean | null; rule: Rule; slots: Slot[]; sample: number | null }
const mappingSources: Record<EffectID, readonly string[]> = {
  lasers: ['laserRed1', 'laserRed2', 'laserGreen1', 'laserGreen2'],
  led: ['red', 'green', 'blue', 'white', 'led1', 'led2', 'led3', 'led4', 'led5', 'led6', 'led7', 'led8'],
  yellow: ['yellowStrobe'],
  strobe: ['strobe'],
}
const fields = [
  'musicMode', 'showStyle', 'showProgram', 'showAccent',
  'showLasers', 'showLEDStrobe', 'showYellowStrobe', 'showYellowSpeed', 'showStrobe', 'showStrobeSpeed',
] as const

function sourceSlots(status: HelperStatus, id: EffectID): Slot[] {
  const slots: Slot[] = []
  for (const fixture of status.config.patch ?? []) {
    const { profile, address, universe } = fixture
    if (!Number.isInteger(universe) || universe < 1 || !Number.isInteger(address) || address < 1 ||
        !status.profiles || !Object.hasOwn(status.profiles, profile)) continue
    const sources = status.profiles[profile]
    if (!Array.isArray(sources)) continue
    const custom = status.config.customProfiles
    const channels = custom && Object.hasOwn(custom, profile) ? custom[profile]?.channels : undefined
    for (const [offset, source] of sources.entries()) {
      const channel = channels?.[offset]
      if (mappingSources[id].includes(source) && address + offset <= 512 &&
          (!channels || (channel?.source === source && (channel.max === undefined || channel.max > 0)))) {
        slots.push({ universe, address: address + offset })
      }
    }
  }
  return slots
}

export function showProgramDiagnostic(
  status: HelperStatus | null, connected: boolean, audio: AudioStatus | null, draft: ShowConfig,
) {
  const matched = connected && status?.capabilities?.showDirector === 1 ? status : null
  const config = matched?.config
  const auto = matched?.capabilities?.studioAuto === 1 &&
    config?.studioAuto === true && matched.studioAutoV1?.enabled === true
  const program = auto ? 'music' : config?.showProgram
  const mode = auto ? 'hybrid' : config?.musicMode
  const style = auto ? autoStyle(config?.showStyle) : config?.showStyle
  const waitingConfig = !!config && !auto && fields.some(key => draft[key] !== config[key])
  const stage = matched?.showDirector?.stage
  const effects: Effect[] = effectKeys.map(([id, key]) => {
    const applied = typeof config?.[key] === 'boolean' ? auto && id !== 'led' && id !== 'strobe' ? false : config[key] : null
    const slots = matched ? sourceSlots(matched, id) : []
    const routed = slots.filter(slot => config?.outputs?.some(route => route.universe === slot.universe))
    const samples = routed.flatMap(({ universe, address }) => {
      const value = matched?.frames?.[String(universe)]?.[address - 1]
      return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 255 ? [value] : []
    })
    const sample = samples.length === routed.length && routed.length !== 0 ? Math.max(...samples) : null
    let rule: Rule
    if (!connected) rule = 'offline'
    else if (!matched) rule = 'unsupported'
    else if (auto && id !== 'led' && id !== 'strobe') rule = 'protected'
    else if (mode === 'off' || style === 'manual') rule = 'manual'
    else if (mode === 'beat') rule = 'tempo'
    else if (program !== 'music') rule = 'phrases'
    else if (applied !== true) rule = 'disabled'
    else if (id === 'yellow' && config?.showYellowSpeed === 0) rule = 'zeroSpeed'
    else if (id === 'strobe' && config?.showStrobeSpeed === 0) rule = 'zeroSpeed'
    else if (!matched.running) rule = 'stopped'
    else if (matched.error) rule = 'routeError'
    else if (slots.length === 0) rule = 'noMapping'
    else if (routed.length === 0) rule = 'noRoute'
    else if (matched.clock?.source === 'deck' && matched.clock.playing === false) rule = 'paused'
    else if (!audio?.enabled || !audio.available || !Number.isFinite(audio.ageMs) || audio.ageMs < 0 || audio.ageMs > 300) rule = 'noAudio'
    else if (audio.state === 'silent' || !Number.isFinite(audio.level) || audio.level <= .01) rule = 'silent'
    else if (id === 'led') rule = 'readyLED'
    else if (sample === null) rule = 'noFrame'
    else if (sample === 0) rule = 'frameZero'
    else rule = 'frameNonzero'
    return { id, applied, slots: id === 'led' ? [] : routed, rule, sample: rule === 'frameZero' || rule === 'frameNonzero' ? sample : null }
  })
  return { stage, program, mode, auto, waitingConfig, effects }
}
