import { NY27_PLAYLIST_NAME, canReadTrack, type LocalTrack } from './ny27LocalLibrary.ts'

export const ny27EngineDropKey = Symbol('ny27EngineDropProvider')
export const ENGINE_TARGET_MAX_AGE = 45_000
const opaqueId = (value: unknown): value is string => typeof value === 'string' && /^[a-z0-9_.:-]{1,100}$/i.test(value)

export type EngineAccessProblem = 'bridge' | 'sign-in' | 'drive' | 'analyzer'
export type EngineTarget =
  | { status: 'blocked'; reason: EngineAccessProblem }
  | {
    status: 'ready'; operatorConsole: true; analyzerTarget: true; playlist: typeof NY27_PLAYLIST_NAME
    driveId: string; driveLabel: string; checkedAt: number
  }

type Target = Extract<EngineTarget, { status: 'ready' }>
export type EngineJobState = 'queued' | 'analyzing' | 'importing' | 'done' | 'failed'
export interface EngineEvidence {
  attemptId: string
  driveId: string
  playlist: typeof NY27_PLAYLIST_NAME
  saved: boolean
  queued: boolean
  job?: { id: string; state: EngineJobState; trackId?: number }
}
export interface EngineDropProvider {
  // Trusted local injection only. A real adapter must retain authorization in the
  // isolated EngineX Console session and verify the same exact analyzer drive.
  inspect(): Promise<EngineTarget>
  send(input: {
    attemptId: string; driveId: string; playlist: typeof NY27_PLAYLIST_NAME;
    // A Blob snapshot, not a File with source folder or other path metadata.
    audio: Blob; filename: string
  }): Promise<EngineEvidence>
  inspectAttempt(input: { attemptId: string; driveId: string; playlist: typeof NY27_PLAYLIST_NAME }): Promise<EngineEvidence | null>
}

type Phase = 'sending' | 'unknown' | 'saved' | 'queued' | 'analyzing' | 'importing' | 'confirmed' | 'failed'
export interface EngineDelivery {
  phase: Phase
  attemptId: string
  driveId: string
  jobId?: string
}
const phaseRank: Record<Phase, number> = { sending: 0, unknown: 0, saved: 1, queued: 2, analyzing: 3, importing: 4, confirmed: 5, failed: 5 }

export function usableEngineTarget(target: EngineTarget, now = Date.now()): target is Target {
  return target.status === 'ready' && target.operatorConsole === true && target.analyzerTarget === true &&
    target.playlist === NY27_PLAYLIST_NAME && opaqueId(target.driveId) && !!target.driveLabel.trim() &&
    Number.isFinite(target.checkedAt) && target.checkedAt <= now && now - target.checkedAt <= ENGINE_TARGET_MAX_AGE
}

function acceptEvidence(current: EngineDelivery, evidence?: EngineEvidence | null): EngineDelivery {
  if (!evidence || evidence.attemptId !== current.attemptId || evidence.driveId !== current.driveId ||
    evidence.playlist !== NY27_PLAYLIST_NAME || evidence.saved !== true) {
    return current.phase === 'sending' ? { ...current, phase: 'unknown' } : current
  }
  let phase: Phase = evidence.queued === true ? 'queued' : 'saved'
  let jobId = current.jobId
  const job = evidence.job
  if (job && opaqueId(job.id) && (!jobId || job.id === jobId) && evidence.queued === true) {
    jobId = job.id
    if (job.state === 'analyzing' || job.state === 'importing' || job.state === 'failed') phase = job.state
    else if (job.state === 'done' && Number.isSafeInteger(job.trackId) && job.trackId! > 0) phase = 'confirmed'
  }
  return phaseRank[phase] >= phaseRank[current.phase] && current.phase !== 'confirmed' && current.phase !== 'failed'
    ? { ...current, phase, jobId } : current
}

export function makeEngineDropFlow(
  provider: EngineDropProvider | null,
  options: { now?: () => number; nonce?: () => string } = {},
) {
  const now = options.now ?? Date.now
  const nonce = options.nonce ?? (() => crypto.randomUUID())
  const records = new Map<LocalTrack, EngineDelivery>()
  const locked = new Set<LocalTrack>()
  return {
    get(track: LocalTrack) { return records.get(track) },
    async inspect() {
      if (!provider) return { status: 'blocked', reason: 'bridge' } as const
      try {
        const result = await provider.inspect()
        return result.status === 'blocked' || usableEngineTarget(result, now())
          ? result : { status: 'blocked', reason: 'analyzer' } as const
      } catch { return { status: 'blocked', reason: 'bridge' } as const }
    },
    async send(track: LocalTrack, target: EngineTarget) {
      if (!provider || !usableEngineTarget(target, now()) || locked.has(track) || records.has(track)) return null
      locked.add(track)
      try {
        if (!await canReadTrack(track) || !usableEngineTarget(target, now())) return null
        const current: EngineDelivery = { phase: 'sending', attemptId: nonce(), driveId: target.driveId }
        // One attempted write per selected file. Lost acknowledgements never
        // trigger a different write or an automatic retry that could duplicate it.
        records.set(track, current)
        let evidence: EngineEvidence | undefined
        try {
          evidence = await provider.send({
            attemptId: current.attemptId, driveId: current.driveId, playlist: NY27_PLAYLIST_NAME,
            filename: track.filename, audio: track.file.slice(0, track.file.size, track.file.type),
          })
        } catch { /* an unavailable acknowledgement does not prove no file was saved */ }
        const result = acceptEvidence(current, evidence)
        records.set(track, result)
        return result
      } finally { locked.delete(track) }
    },
    async refresh(track: LocalTrack) {
      const current = records.get(track)
      if (!provider || !current || locked.has(track) || current.phase === 'sending') return current ?? null
      locked.add(track)
      try {
        let evidence: EngineEvidence | null = null
        try {
          evidence = await provider.inspectAttempt({
            attemptId: current.attemptId, driveId: current.driveId, playlist: NY27_PLAYLIST_NAME,
          })
        } catch { /* read-only check may fail; retain the previous verified state */ }
        const updated = acceptEvidence(current, evidence)
        records.set(track, updated)
        return updated
      } finally { locked.delete(track) }
    },
  }
}

const adapterFlows = new WeakMap<EngineDropProvider, ReturnType<typeof makeEngineDropFlow>>()

export function engineDropForProvider(provider: EngineDropProvider | null) {
  if (!provider) return makeEngineDropFlow(null)
  const saved = adapterFlows.get(provider)
  if (saved) return saved
  const flow = makeEngineDropFlow(provider)
  adapterFlows.set(provider, flow)
  return flow
}
