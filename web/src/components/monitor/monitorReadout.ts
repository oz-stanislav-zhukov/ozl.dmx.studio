import { audioFlow, type AudioFlowReport } from '../audio/audioFlow.ts'
import type { AudioStatus, HelperStatus } from '../../services/types'

const triggers = ['no_input', 'quiet', 'input', 'breath', 'return', 'drop_onset', 'rising_energy', 'different_attack', 'downbeat_attack'] as const
type Trigger = typeof triggers[number]
type Link = 'loading' | 'offline' | 'stale' | 'live'
type Reason = 'loading' | 'offline' | 'stale' | 'outputError' | 'noRoutes' | 'unserved' | 'noFrame' |
  'inputBusy' | 'inputStale' | 'inputStarting' | 'inputUnavailable' | 'inputSilent' |
  'clockFallback' | 'clockPaused' | 'noClock' | 'trigger' | 'preview' | 'unknownOutput' | 'unknown'

function appliedTrigger(director: HelperStatus['showDirector']): Trigger | null {
  if (!director || typeof director !== 'object' || !('trigger' in director)) return null
  return triggers.find(trigger => director.trigger === trigger) ?? null
}

function reason(flow: AudioFlowReport, link: Link, trigger: Trigger | null): Reason {
  if (link !== 'live') return link
  const { input, clock, output, mode } = flow
  if (output.error) return 'outputError'
  if (output.configured === 0) return 'noRoutes'
  if (output.unserved.length > 0) return 'unserved'
  if (output.running === true && !output.frames.length) return 'noFrame'
  if (mode === 'audio' || mode === 'hybrid') {
    switch (input.state) {
      case 'busy': return 'inputBusy'
      case 'stale': return 'inputStale'
      case 'starting': return 'inputStarting'
      case 'unavailable': return 'inputUnavailable'
      case 'silent': return 'inputSilent'
    }
  }
  if (mode === 'beat' || mode === 'hybrid' || clock.follows) {
    if (clock.bpm === null) return 'noClock'
    if (clock.kind === 'fallback') return 'clockFallback'
    if (clock.kind === 'deck' && clock.playing === false) return 'clockPaused'
  }
  if (trigger) return 'trigger'
  if (output.running === null) return 'unknownOutput'
  if (output.running === false) return 'preview'
  return 'unknown'
}

export function monitorReadout(status: HelperStatus | null, audio: AudioStatus | null, connected: boolean, loading: boolean, expired: boolean) {
  const flow = audioFlow(status, audio, connected, loading)
  const link: Link = flow.link === 'offline' && status && expired ? 'stale' : flow.link
  const trigger = link === 'live' ? appliedTrigger(status?.showDirector) : null
  return { ...flow, link, trigger, reason: reason(flow, link, trigger) }
}

export type MonitorReadout = ReturnType<typeof monitorReadout>
