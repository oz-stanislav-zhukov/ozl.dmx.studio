'use strict'

// Answers "is this track already on the player" from a read-only copy of its
// Engine library. The copy is fetched again only after Engine has changed it.
const fs = require('node:fs/promises')
const path = require('node:path')
const { gunzipSync } = require('node:zlib')

const every = 15_000
const playlist = 'NY27 Requests'
// The same name is typed with Cyrillic or Latin letters that look alike (МС and MC).
const alike = { а: 'a', в: 'b', е: 'e', к: 'k', м: 'm', н: 'h', о: 'o', р: 'p', с: 'c', т: 't', у: 'y', х: 'x' }
const fold = value => String(value ?? '').toLowerCase().replace(/ё/g, 'е').replace(/[авекмнорстух]/g, c => alike[c])
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

function readTracks(file) {
  const { DatabaseSync } = require('node:sqlite')
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    return db.prepare(`SELECT t.id, t.artist, t.title, t.filename, t.length, t.isAnalyzed AS analyzed,
      EXISTS(SELECT 1 FROM PlaylistEntity e JOIN Playlist p ON p.id = e.listId
        WHERE e.trackId = t.id AND p.title = ?) AS requested
      FROM Track t WHERE t.path NOT LIKE 'streaming://%' ORDER BY t.id DESC`).all(playlist).map(row => ({
      id: row.id, artist: row.artist || '', title: row.title || row.filename || '', analyzed: !!row.analyzed,
      requested: !!row.requested, seconds: Number(row.length) || 0,
      words: fold([row.artist, row.title, row.filename].join(' ')),
    }))
  } finally { db.close() }
}

function createNumarkLibrary({ directory, load, read = readTracks, now = Date.now }) {
  let rows, stamp = '', checked = -Infinity, job, fine = false
  async function refresh() {
    const file = path.join(directory, 'numark-library.db')
    const reply = await load(stamp)
    if (reply.data) {
      await fs.writeFile(file, gunzipSync(reply.data, { maxOutputLength: 256 * 1024 * 1024 }))
      try { rows = read(file) } finally { await fs.rm(file, { force: true }).catch(() => {}) }
      stamp = reply.stamp
    }
  }
  // A failed check is reported as such: an old copy must not answer "not there".
  function fresh() {
    if (job || now() - checked < every) return job
    job = refresh().then(() => { fine = !!rows }, () => { fine = false })
      .finally(() => { checked = now(); job = undefined })
    return job
  }
  async function find(queries) {
    if (!Array.isArray(queries) || queries.length > 200 || queries.some(q => typeof q !== 'string' || q.length > 256)) {
      throw Error('query')
    }
    await fresh()
    if (!fine) return { ok: false, results: [] }
    return { ok: true, results: queries.map(query => {
      const words = fold(query).split(' ').filter(Boolean)
      if (!words.length) return []
      return rows.filter(row => words.every(word => row.words.includes(word))).slice(0, 20).map(row => ({
        source: 'library', title: row.title.slice(0, 240), artist: row.artist.slice(0, 240), ref: String(row.id),
        time: row.seconds ? Math.floor(row.seconds / 60) + ':' + String(Math.floor(row.seconds % 60)).padStart(2, '0') : '',
        analyzed: row.analyzed, requested: row.requested, score: words.length + 3,
      }))
    }) }
  }
  return { find }
}

const loadLibrary = getOrigin => async known => {
  const response = await fetch(getOrigin() + '/api/library?known=' + encodeURIComponent(known),
    { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(40_000) })
  if (!response.ok) throw Error('library')
  const stamp = response.headers.get('x-library-stamp') || ''
  return response.status === 204 ? { stamp } : { stamp, data: Buffer.from(await response.arrayBuffer()) }
}

module.exports = { createNumarkLibrary, loadLibrary, readTracks, fold }
