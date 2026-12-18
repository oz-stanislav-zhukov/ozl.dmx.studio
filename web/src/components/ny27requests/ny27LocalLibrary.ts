import { AUDIO_EXTENSIONS, readLocalAudio } from './localAudioTags.ts'

export const NY27_PLAYLIST_NAME = 'NY27 Requests'
export const NY27_PLAYLIST_FILE = NY27_PLAYLIST_NAME + '.m3u8'
export const MAX_LOCAL_FILES = 4000
export const MAX_PLAYLIST_ITEMS = 200
const MAX_MATCHES = 12

export interface TrackQuery { title: string; artist: string; version: string }
export interface TrackInput extends Blob { readonly name: string; readonly webkitRelativePath: string }
export interface LocalTrack extends TrackQuery {
  id: string
  file: TrackInput
  filename: string
  relativePath: string
  extension: string
  titleSource: 'tags' | 'filename'
  search: TrackQuery
}
export interface TrackMatch { track: LocalTrack; exact: boolean; score: number }
export interface LocalLibrary {
  tracks: LocalTrack[]
  folder: string
  scanned: number
  unreadable: number
  limited: boolean
  rejected: number
}

const hiddenControl = /[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/
const versionToken = /(?:\b(?:remix(?:ed)?|mix|edit|version|remaster(?:ed)?|extended|instrumental|bootleg|acoustic|vip|dub|rework)\b|ремикс|микс|версия)/iu
const extensionOf = (name: string) => name.match(/\.([a-z0-9]{2,5})$/i)?.[1].toLowerCase() ?? ''
const safePathPart = (part: string) => !!part.trim() && part !== '.' && part !== '..' &&
  !hiddenControl.test(part) && !/[\\/:]/u.test(part)

function selectedPath(file: TrackInput) {
  const path = file.webkitRelativePath
  if (!path || path.length > 1024) return undefined
  const [folder, ...parts] = path.split('/')
  if (!safePathPart(folder) || !parts.length || parts.at(-1) !== file.name ||
    !parts.every(part => safePathPart(part) && !part.startsWith('.'))) return undefined
  return { folder, relativePath: parts.join('/') }
}

export function splitVersion(title: string) {
  const end = title.match(/^(.*?)\s*(?:\(([^()]+)\)|\[([^\[\]]+)\])$/u)
  const version = end?.[2] ?? end?.[3] ?? ''
  if (end?.[1].trim() && versionToken.test(version)) return { title: end[1].trim(), version: version.trim() }
  return { title: title.trim(), version: '' }
}

function filenameMetadata(name: string, extension: string) {
  const stem = name.slice(0, -(extension.length + 1)).replace(/^\d{1,3}[ ._-]+(?=\p{L})/u, '')
  const mark = /\s+[-–—]\s+/u.exec(stem)
  return mark ? { artist: stem.slice(0, mark.index).trim(), ...splitVersion(stem.slice(mark.index + mark[0].length)) }
    : { artist: '', ...splitVersion(stem) }
}

export function normalizeTrackText(value: string) {
  return value.slice(0, 240).normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase()
    .replace(/&/g, ' and ').replace(/[’']/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

function queryText(query: TrackQuery): TrackQuery {
  return {
    title: normalizeTrackText(query.title), artist: normalizeTrackText(query.artist),
    version: normalizeTrackText(query.version),
  }
}

export async function indexLocalTracks(
  files: Iterable<TrackInput>, options: { signal?: AbortSignal; onProgress?: (done: number, total: number) => void } = {},
): Promise<LocalLibrary> {
  const pending: Array<{ file: TrackInput; relativePath: string; extension: string }> = []
  const seen = new Set<string>()
  let folder = '', limited = false, rejected = 0
  for (const file of files) {
    if (options.signal?.aborted) throw new DOMException('aborted', 'AbortError')
    const extension = extensionOf(file.name)
    if (!AUDIO_EXTENSIONS.has(extension)) continue
    const path = selectedPath(file)
    if (!path || (folder && path.folder !== folder)) { rejected++; continue }
    folder ||= path.folder
    if (seen.has(path.relativePath)) continue
    if (pending.length >= MAX_LOCAL_FILES) { limited = true; break }
    seen.add(path.relativePath)
    pending.push({ file, extension, relativePath: path.relativePath })
  }
  const tracks: LocalTrack[] = []
  let done = 0, unreadable = 0
  options.onProgress?.(done, pending.length)
  for (let i = 0; i < pending.length; i += 8) {
    if (options.signal?.aborted) throw new DOMException('aborted', 'AbortError')
    const items = await Promise.all(pending.slice(i, i + 8).map(async ({ file, extension, relativePath }, offset) => {
      try {
        const tags = await readLocalAudio(file, extension)
        if (!tags) return null
        const fallback = filenameMetadata(file.name, extension)
        const names = tags.title ? splitVersion(tags.title) : fallback
        const metadata = {
          title: names.title || file.name, artist: tags.artist ?? fallback.artist,
          version: tags.version || names.version || fallback.version,
        }
        const result: LocalTrack = {
          ...metadata, extension, id: String(i + offset), filename: file.name, file, relativePath,
          titleSource: tags.title ? 'tags' : 'filename', search: queryText(metadata),
        }
        return result
      } catch { return null }
    }))
    for (const item of items) if (item) tracks.push(item); else unreadable++
    done += items.length
    options.onProgress?.(done, pending.length)
  }
  if (options.signal?.aborted) throw new DOMException('aborted', 'AbortError')
  return { tracks, folder, scanned: done, unreadable, limited, rejected }
}

function tokenSimilar(a: string, b: string) {
  if (a === b) return 1
  if (a.length < 4 || b.length < 4 || Math.abs(a.length - b.length) > 1) return 0
  // One edit, or one adjacent transposition. Never fuzzy-match short artist initials.
  let i = 0
  while (a[i] === b[i]) i++
  if (a.length === b.length) {
    return a.slice(i + 1) === b.slice(i + 1) ||
      (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2)) ? 0.8 : 0
  }
  const [longer, shorter] = a.length > b.length ? [a, b] : [b, a]
  return longer.slice(i + 1) === shorter.slice(i) ? 0.8 : 0
}

function similarity(a: string, b: string, title = false) {
  if (!a || !b) return 0
  if (a === b) return 1
  if (a.length > 2 && (' ' + b + ' ').includes(' ' + a + ' ')) return title ? 0.76 : 0.91
  if (b.length > 3 && (' ' + a + ' ').includes(' ' + b + ' ')) return title ? 0.73 : 0.84
  const left = a.split(' '), right = b.split(' ')
  const consumed = new Set<number>()
  let total = 0
  for (const word of left) {
    let found = -1, best = 0
    for (let i = 0; i < right.length; i++) {
      if (consumed.has(i)) continue
      const score = tokenSimilar(word, right[i])
      if (score > best) { found = i; best = score }
      if (best === 1) break
    }
    if (found >= 0) { consumed.add(found); total += best }
  }
  return (2 * total) / (left.length + right.length)
}

export function searchLocalTracks(tracks: readonly LocalTrack[], query: TrackQuery): TrackMatch[] {
  const extracted = splitVersion(query.title)
  const q = queryText({ ...query, title: extracted.title, version: query.version || extracted.version })
  if (!q.title && !q.artist) return []
  const matches: TrackMatch[] = []
  for (const track of tracks) {
    const stored = track.search
    const title = similarity(q.title, stored.title, true)
    const artist = similarity(q.artist, stored.artist)
    const version = similarity(q.version, stored.version)
    if (q.title ? title < 0.58 : artist < 0.64) continue
    const exact = (!q.title || title === 1) && (!q.artist || artist === 1) && (!q.version || version === 1)
    const score = (q.title ? title * 0.61 : 0) + (q.artist ? artist * (q.title ? 0.24 : 0.77) : 0) +
      (q.version ? version * 0.15 : 0)
    matches.push({ track, exact, score })
  }
  return matches.sort((a, b) => Number(b.exact) - Number(a.exact) || b.score - a.score ||
    a.track.title.localeCompare(b.track.title, undefined, { sensitivity: 'base' }) ||
    a.track.relativePath.localeCompare(b.track.relativePath, undefined, { numeric: true })).slice(0, MAX_MATCHES)
}

export async function canReadTrack(track: LocalTrack) {
  // A stale browser File snapshot can reject if the file moved or was replaced.
  try { return (await track.file.slice(0, 12).arrayBuffer()).byteLength === 12 } catch { return false }
}

function metadataLine(value: string) { return value.replace(/[\r\n\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/g, ' ').trim() }

export function makeNy27Playlist(tracks: readonly LocalTrack[]) {
  if (!tracks.length || tracks.length > MAX_PLAYLIST_ITEMS) throw new Error('empty_or_full')
  const lines = ['#EXTM3U', '#PLAYLIST:' + NY27_PLAYLIST_NAME]
  const seen = new Set<string>()
  let root = ''
  for (const track of tracks) {
    const path = selectedPath(track.file)
    if (!path || (root && path.folder !== root) || path.relativePath !== track.relativePath ||
        !AUDIO_EXTENSIONS.has(extensionOf(track.file.name)) || seen.has(path.relativePath)) {
      throw new Error('invalid_local_selection')
    }
    root ||= path.folder
    seen.add(path.relativePath)
    const label = [track.artist, track.title].filter(Boolean).join(' - ') + (track.version ? ' (' + track.version + ')' : '')
    lines.push('#EXTINF:-1,' + metadataLine(label), './' + path.relativePath)
  }
  return lines.join('\r\n') + '\r\n'
}
