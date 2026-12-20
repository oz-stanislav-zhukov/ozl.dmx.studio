import { Refusal } from './validate.js'

const PIECES = 120, LIFE = 120_000

// The public site accepts only small requests, so a large body arrives in
// pieces and the real call then names them. A few transfers per device, in memory.
export function createParts(now) {
  const transfers = new Map()
  return {
    add(session, body) {
      const { id, index, total, piece } = body
      if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id) || !Number.isInteger(total) || total < 1 || total > PIECES ||
          !Number.isInteger(index) || index < 0 || index >= total || typeof piece !== 'string' ||
          piece.length > 8192 || !/^[A-Za-z0-9_-]+$/.test(piece)) throw new Refusal(400, 'invalid-piece')
      for (const [key, row] of transfers) if (row.until <= now()) transfers.delete(key)
      const place = session.device + ' ' + id
      let row = transfers.get(place)
      if (!row) {
        const mine = [...transfers.keys()].filter(key => key.startsWith(session.device + ' '))
        if (mine.length >= 3) transfers.delete(mine[0])
        if (transfers.size >= 64) throw new Refusal(429, 'rate-limited')
        transfers.set(place, row = { pieces: Array(total), until: now() + LIFE })
      }
      if (row.pieces.length !== total) throw new Refusal(400, 'invalid-piece')
      row.pieces[index] = piece
      return { ok: true }
    },
    join(session, id) {
      const row = transfers.get(session.device + ' ' + id)
      transfers.delete(session.device + ' ' + id)
      if (!row || row.until <= now() || row.pieces.includes(undefined)) throw new Refusal(409, 'pieces-lost')
      let value
      try { value = JSON.parse(Buffer.from(row.pieces.join(''), 'base64url').toString('utf8')) } catch { throw new Refusal(400, 'json-only') }
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Refusal(400, 'json-only')
      return value
    },
  }
}
