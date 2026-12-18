// Pure parsers for the pinned EngineX OS r4 Wi‑Fi Drop responses.
// A future authenticated adapter keeps the returned relative paths private.
import { NY27_PLAYLIST_NAME } from './ny27LocalLibrary.ts'
import type { EngineEvidence, EngineJobState } from './ny27EngineDrop.ts'

type JsonDict = Record<string, unknown>
const dict = (value: unknown): JsonDict => value && typeof value === 'object' && !Array.isArray(value) ? value as JsonDict : {}
const badPart = /[\\:\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/u
const safePart = (part: string) => !!part.trim() && part !== '..' && part !== '.' && !badPart.test(part)
const analyzedStates: ReadonlySet<unknown> = new Set(['queued', 'analyzing', 'importing', 'done', 'error'])

export function parseR4DropReply(raw: unknown): { savedRelative: string; queued: boolean } | null {
  const body = dict(raw)
  if (!Array.isArray(body.saved) || body.saved.length !== 1 || typeof body.saved[0] !== 'string' ||
    (body.imported !== 0 && body.imported !== 1)) return null
  const relative = body.saved[0]
  const parts = relative.split('/')
  if (relative.length > 768 || !parts.every(safePart) || parts.length !== 3 ||
    parts[0] !== 'Wi-Fi Drop' || parts[1] !== NY27_PLAYLIST_NAME) return null
  // Increment of imported means queued, not verified membership. Even a
  // non-2xx response can carry a file that has already been saved.
  return { savedRelative: relative, queued: body.imported === 1 }
}

export function exactR4DropJob(
  raw: unknown, target: { drivePath: string; savedRelative: string; preUploadIds: ReadonlySet<string>; priorJobId?: string },
): EngineEvidence['job'] | undefined {
  const drive = target.drivePath.replace(/\/+$/, '')
  if (!drive.startsWith('/') || !drive.slice(1).split('/').every(safePart)) return undefined
  if (!parseR4DropReply({ saved: [target.savedRelative], imported: 1 })) return undefined
  const jobs = dict(raw).jobs
  if (!Array.isArray(jobs) || jobs.length > 2000) return undefined
  const expected = 'drop:' + drive + '/' + target.savedRelative
  const matches = jobs.map(dict).filter(job =>
    typeof job.id === 'string' && /^[\-a-z0-9_.:]{1,100}$/i.test(job.id) &&
    !target.preUploadIds.has(job.id) && (!target.priorJobId || job.id === target.priorJobId) &&
    job.sessionId === 'wifi-drop' && job.playlist === NY27_PLAYLIST_NAME &&
    dict(job.track).id === expected && analyzedStates.has(job.state))
  if (matches.length !== 1) return undefined
  const job = matches[0]
  return {
    id: job.id as string, state: job.state === 'error' ? 'failed' : job.state as EngineJobState,
    trackId: typeof job.trackId === 'number' && Number.isSafeInteger(job.trackId) && job.trackId > 0
      ? job.trackId : undefined,
  }
}
