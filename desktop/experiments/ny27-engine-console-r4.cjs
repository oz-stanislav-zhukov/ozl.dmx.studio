'use strict'

// REVIEW CANDIDATE ONLY. Not in desktop/build.cjs appFiles, no IPC registration,
// no real login, upload, filesystem paths, credential APIs, or renderer bridge.
const { randomUUID } = require('node:crypto')

const PLAYLIST = 'NY27 Requests'
const AUDIO_MAX_BYTES = 32 * 1024 * 1024
const MAX_DRIVE_JSON = 32 * 1024
const MS = 3000
const UNSAFE = /[\\/:*?"<>|\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/u
// This conservative intersection is accepted by Wi-Fi Drop and our local
// bounded audio parser. Extension and signature are necessary, not playback proof.
const SAFE_AUDIO_TYPES = Object.freeze({
  mp3: 'audio/mpeg', flac: 'audio/flac', wav: 'audio/wav', aif: 'audio/aiff', aiff: 'audio/aiff',
  aac: 'audio/aac', m4a: 'audio/mp4', ogg: 'audio/ogg',
})

function normalizeApprovedOrigin(raw) {
  try {
    const u = new URL(raw)
    if (u.protocol !== 'http:' || u.hostname !== '127.0.0.1' || !u.port ||
        u.username || u.password || u.pathname !== '/' || u.search || u.hash) return null
    if (raw !== u.origin && raw !== u.origin + '/') return null
    return u.origin
  } catch { return null }
}

function safeComponent(value, maxBytes) {
  return typeof value === 'string' && value.length > 0 && Buffer.byteLength(value, 'utf8') <= maxBytes &&
    value.trim() === value && !value.startsWith('.') && !UNSAFE.test(value)
}

function boundedDriveList(raw) {
  if (!Array.isArray(raw) || raw.length > 64) return null
  const rows = []
  const seen = new Set()
  for (const row of raw) {
    if (!row || typeof row !== 'object' || Array.isArray(row) ||
        !safeComponent(row.name, 200) || seen.has(row.name) ||
        !['internal', 'hd', 'sd', 'usb', 'drive'].includes(row.kind) ||
        !Number.isSafeInteger(row.free) || !Number.isSafeInteger(row.total) ||
        row.free < 0 || row.total < row.free) return null
    // No mount paths are kept or returned by the r4 read-only candidate.
    seen.add(row.name)
    rows.push({ label: row.name, kind: row.kind, freeBytes: row.free })
  }
  return rows
}

async function boundedJSON(response) {
  const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  const length = response.headers.get('content-length')
  if (type !== 'application/json' || !response.body ||
      (length != null && (!/^\d{1,9}$/.test(length) || Number(length) > MAX_DRIVE_JSON))) {
    await response.body?.cancel().catch(() => {})
    return null
  }
  const reader = response.body.getReader()
  const pieces = []
  let count = 0
  try {
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) break
      count += chunk.value.byteLength
      if (count > MAX_DRIVE_JSON) {
        await reader.cancel()
        return null
      }
      pieces.push(chunk.value)
    }
    const data = Buffer.concat(pieces, count)
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data))
  } catch { return null }
  finally { reader.releaseLock() }
}

async function verifyStagingFile(input) {
  // Main-local Blob passed only after a user selects/confirms a file. There
  // is no API parameter for a path and no disk/native read in this candidate.
  if (!input || !(input.audio instanceof Blob) || input.audio.size < 12 ||
      input.audio.size > AUDIO_MAX_BYTES || !safeComponent(input.filename, 185)) return null
  const extension = input.filename.match(/\.([a-z0-9]+)$/i)?.[1].toLowerCase()
  if (!extension || !Object.hasOwn(SAFE_AUDIO_TYPES, extension)) return null
  const { readLocalAudio } = await import('../../web/src/components/ny27requests/localAudioTags.ts')
  try {
    const audio = input.audio.slice(0, input.audio.size, SAFE_AUDIO_TYPES[extension])
    if (!await readLocalAudio(audio, extension)) return null
    // Retain display metadata only; this candidate never serializes audio
    // into IPC/native clipboard or leaves it staged in the network handler.
    return {
      sourceState: 'staged-only', filename: input.filename, bytes: audio.size,
      playlist: PLAYLIST, audioType: SAFE_AUDIO_TYPES[extension],
    }
  } catch { return null }
}

function bindNativeR4Staging({ approvedOrigin, ownerWindow, ownerSession }) {
  const origin = normalizeApprovedOrigin(approvedOrigin)
  const view = ownerWindow?.webContents
  if (!origin || !view || ownerWindow.isDestroyed() || view.session !== ownerSession ||
      ownerSession.storagePath !== null || typeof ownerSession.fetch !== 'function') {
    throw new Error('An explicitly approved, non-persistent, window-owned loopback Console is required.')
  }
  const basePage = origin + '/'
  const exactDrives = origin + '/api/drives'
  const lifetime = new AbortController()
  const invalidate = () => lifetime.abort()
  ownerWindow.once('closed', invalidate)
  const here = () => !lifetime.signal.aborted && !ownerWindow.isDestroyed() &&
    !view.isDestroyed() && view.session === ownerSession && view.getURL() === basePage
  let busy = false, cached
  const blocked = reason => ({ ready: false, authenticated: false, reason, drives: [] })

  async function inspect() {
    if (!here()) return blocked('console')
    if (busy) return blocked('checking')
    busy = true
    cached = undefined
    let response
    try {
      response = await ownerSession.fetch(exactDrives, {
        method: 'GET', cache: 'no-store', credentials: 'include', redirect: 'error',
        bypassCustomProtocolHandlers: true, headers: { Accept: 'application/json' },
        signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(MS)]),
      })
      // Electron 45 session.fetch may leave Response.url empty. The request
      // still has one fixed origin and a no-redirect gate in Chromium. Reject
      // any supplied different URL, any reported redirect, and all 3xx.
      if (!here() || (response.url && response.url !== exactDrives) || response.redirected ||
          (response.status >= 300 && response.status < 400)) return blocked('console')
      if (response.status === 401 || response.status === 403 || response.status === 429) return blocked('sign-in')
      if (!response.ok) return blocked('console')
      const drives = boundedDriveList(await boundedJSON(response))
      if (!here() || !drives) return blocked('console')
      // r4 never discloses the active Jobs Library.Root in this API. Volume
      // presence, free bytes, kind, prior jobs and login are NOT an import grant.
      const display = drives.map(row => Object.freeze({ id: randomUUID(), ...row }))
      cached = { display, until: Date.now() + 12_000 }
      return { ready: false, authenticated: true, reason: 'analyzer-unverified', drives: display }
    } catch { return blocked('console') }
    finally {
      if (response?.body && !response.bodyUsed) await response.body.cancel().catch(() => {})
      busy = false
    }
  }

  return Object.freeze({
    inspect,
    async confirmLocalStage(input) {
      const prepared = await verifyStagingFile(input)
      return prepared ? { ...prepared, reason: 'analyzer-unverified' } : null
    },
    // Scope is the label chosen by the owner, only informational. No method
    // here can reclassify a writable drive as an analyzed playlist target.
    reviewDrive(id) {
      if (!here() || !cached || Date.now() >= cached.until) return null
      const drive = cached.display.find(item => item.id === id)
      return drive ? { label: drive.label, playlist: PLAYLIST, ready: false, reason: 'analyzer-unverified' } : null
    },
    close() {
      invalidate()
      ownerWindow.removeListener('closed', invalidate)
      cached = undefined
    },
  })
}

module.exports = { PLAYLIST, AUDIO_MAX_BYTES, bindNativeR4Staging, normalizeApprovedOrigin }
