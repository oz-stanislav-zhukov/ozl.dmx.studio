import { createHash } from 'node:crypto'
import * as check from './validate.js'
import { Refusal } from './validate.js'

// Pictures and keys of played tracks, for the histories on the site. A track is
// known by its title and artist only, so every history finds the same cover.
const KEPT = 20_000, IMAGE = 40_000, KEY = /^(?:[1-9]|1[0-2])[AB]$/
const plain = (value, max) => [...String(value)].slice(0, max).join('').normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim()

// The site counts the same id in src/history/covers.js.
export function coverId(title, artist = '') {
  const name = plain(title, 160).replace(/\.(?:mp3|wav|flac|m4a|aac|ogg|aiff?|alac|opus|mp4)$/, '')
  return createHash('sha256').update(name + '\n' + plain(artist, 120)).digest('hex').slice(0, 24)
}

export function createCovers(db, now) {
  const find = db.prepare('SELECT key, image IS NOT NULL AS art FROM covers WHERE id = ?')
  const image = db.prepare('SELECT image FROM covers WHERE id = ? AND image IS NOT NULL')
  const count = db.prepare('SELECT COUNT(*) AS n FROM covers')
  // A known picture stays, a key may arrive later than the track itself.
  const save = db.prepare(`INSERT INTO covers (id, key, image, updated) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET
    key = CASE WHEN excluded.key <> '' THEN excluded.key ELSE key END, image = COALESCE(image, excluded.image), updated = excluded.updated`)

  return {
    put(body) {
      const title = check.line(body.title, 200, 'title'), artist = check.line(body.artist ?? '', 200, 'artist')
      const key = typeof body.key === 'string' && KEY.test(body.key) ? body.key : ''
      let picture = null
      if (body.src !== undefined) {
        const data = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/.exec(typeof body.src === 'string' ? body.src : '')?.[1]
        picture = data ? Buffer.from(data, 'base64') : null
        if (!picture || picture.length > IMAGE || picture[0] !== 0xff || picture[1] !== 0xd8) throw new Refusal(400, 'invalid-cover')
      }
      if (!title) throw new Refusal(400, 'invalid-title')
      const id = coverId(title, artist), known = find.get(id)
      if (!known && count.get().n >= KEPT) throw new Refusal(409, 'covers-full')
      if (!known || key && key !== known.key || picture && !known.art) save.run(id, key, picture, now())
      return { need: !known?.art && !picture }
    },
    list(ids) {
      if (!ids.length || ids.length > 60 || ids.some(id => !/^[0-9a-f]{24}$/.test(id))) throw new Refusal(400, 'invalid-cover')
      return { covers: Object.fromEntries(ids.flatMap(id => {
        const row = find.get(id)
        return row ? [[id, { key: row.key, art: !!row.art }]] : []
      })) }
    },
    image(id) {
      const row = image.get(id)
      if (!row) throw new Refusal(404, 'not-found')
      return Buffer.from(row.image)
    },
  }
}
